#!/usr/bin/env node
// Smoke test for the packed CLI with disposable data: install the npm tarball
// into a temporary prefix, then exercise SQLite, the stdio MCP server, doctor
// and the refusal paths that must hold on Windows. Prints one line per check.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const isWindows = process.platform === "win32";
const repo = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "faber-board-smoke-"));
const prefix = path.join(root, "prefix");
const home = path.join(root, "home");
fs.mkdirSync(home, { recursive: true });
const SECRET_MARKER = "synthetic-secret-marker-7f3c";

const env = {
  ...process.env,
  FABER_BOARD_HOME: path.join(home, "board"),
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, "AppData", "Roaming"),
  LOCALAPPDATA: path.join(home, "AppData", "Local"),
  npm_config_cache: path.join(root, "npm-cache"),
};
const binDir = isWindows ? prefix : path.join(prefix, "bin");
// Windows names the variable "Path"; keep the existing key so the search path is not lost.
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
env[pathKey] = `${binDir}${path.delimiter}${env[pathKey] ?? ""}`;

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` - ${detail}` : ""}`);
  if (!ok) failures += 1;
}

// The bin shim is faber-board.cmd on Windows, so run it through the shell.
function board(args, extraEnv = {}, input) {
  const r = spawnSync("faber-board", args, {
    env: { ...env, ...extraEnv },
    encoding: "utf8",
    shell: isWindows,
    input,
    timeout: 60_000,
  });
  return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
}

function json(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => path.join(d.parentPath ?? d.path, d.name));
}

console.log(`platform=${process.platform} arch=${process.arch} node=${process.version} os=${os.release()}`);

// 1. Pack and install into a disposable prefix.
const packOut = execFileSync(isWindows ? "npm.cmd" : "npm", ["pack", "--json", "--pack-destination", root], { cwd: repo, encoding: "utf8", shell: isWindows });
const pack = json(packOut)[0];
const tarball = path.join(root, pack.filename);
console.log(`INFO npm pack: ${pack.entryCount} files`);
execFileSync(isWindows ? "npm.cmd" : "npm", ["install", "-g", "--prefix", prefix, tarball, "--no-audit", "--no-fund"], { env, encoding: "utf8", shell: isWindows, stdio: "pipe" });

const version = board(["--version"]);
check("packed CLI runs", version.code === 0, version.out.trim());

// 2. SQLite CLI.
const init = board(["init", "--json"]);
check("init (SQLite)", init.code === 0, init.code === 0 ? "" : init.err.trim());
const added = board(["add", "Windows smoke card", "--access", "write", "--json"]);
const addedJson = json(added.out);
const key = addedJson?.card?.key ?? addedJson?.key;
check("add with write access", added.code === 0 && typeof key === "string", key ?? added.err.trim());
const readOnly = board(["add", "Must be refused", "--json"]);
check("add refused at default read-only access", readOnly.code !== 0 && /ACCESS_DENIED/.test(readOnly.out + readOnly.err));
const moved = board(["move", key ?? "missing", "in_progress", "--access", "write", "--json"]);
check("move", moved.code === 0, moved.code === 0 ? "" : (moved.out + moved.err).trim().slice(0, 200));
const listed = board(["list", "--json"]);
check("list shows the card", listed.code === 0 && listed.out.includes(key ?? "\u0000"));

// 3. Doctor permission reporting.
const doctor = json(board(["doctor", "--json"]).out);
const permCheck = doctor?.checks?.find((c) => c.id === "permissions");
const expected = isWindows ? "warn" : "pass";
check(`doctor permissions reports ${expected}`, permCheck?.status === expected, permCheck ? `${permCheck.status}: ${permCheck.message}` : "no permissions check");

// 4. Local stdio MCP server: initialize, tools/list, board_list.
const mcpResult = await new Promise((resolve) => {
  const proc = spawn("faber-board", ["mcp", "--access", "read"], { env, shell: isWindows, stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  const responses = new Map();
  const timer = setTimeout(() => { proc.kill(); resolve({ responses, timedOut: true }); }, 30_000);
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      const msg = json(line);
      if (msg?.id !== undefined) responses.set(msg.id, msg);
      if (responses.has(3)) { clearTimeout(timer); proc.stdin.end(); proc.kill(); resolve({ responses, timedOut: false }); }
    }
  });
  const send = (m) => proc.stdin.write(`${JSON.stringify(m)}\n`);
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "board_list", arguments: {} } });
});
const tools = mcpResult.responses.get(2)?.result?.tools ?? [];
check("MCP initialize", mcpResult.responses.get(1)?.result !== undefined, mcpResult.timedOut ? "timed out" : "");
check("MCP tools/list", tools.some((t) => t.name === "board_list"), `${tools.length} tools`);
check("MCP board_list returns the card", JSON.stringify(mcpResult.responses.get(3)?.result ?? {}).includes(key ?? "\u0000"));

// 5. Existing Vikunja connection: on Windows, refuse before the token is read
// or any secret is written. The address is unreachable on purpose.
const connect = board(
  ["init", "--provider", "vikunja", "--url", "http://127.0.0.1:9", "--project", "1", "--profile", "remote", "--json"],
  { FABER_BOARD_VIKUNJA_TOKEN: SECRET_MARKER },
);
const leaked = [...filesUnder(home)].filter((f) => {
  try { return fs.readFileSync(f).includes(SECRET_MARKER); } catch { return false; }
});
check("no file contains the token after connect", leaked.length === 0, leaked.length ? `${leaked.length} file(s)` : "");
if (isWindows) {
  check("connect refused with PERMISSION_ERROR on Windows", connect.code !== 0 && /PERMISSION_ERROR/.test(connect.out + connect.err));
  check("no credential file created", filesUnder(path.join(home, "board", "credentials")).length === 0);
} else {
  check("connect fails on the unreachable address", connect.code !== 0);
}

// 6. Automatic local Vikunja methods must be unavailable on Windows.
if (isWindows) {
  for (const method of ["native", "compose"]) {
    const r = board(["init", "--provider", "vikunja", "--install", method, "--yes", "--json"]);
    check(`install ${method} refused on Windows`, r.code !== 0, (r.out + r.err).trim().split("\n")[0]?.slice(0, 200));
  }
  check("no managed instance created", !fs.existsSync(path.join(home, "board", "data", "vikunja")) && filesUnder(path.join(home, "board", "credentials")).length === 0);
}

fs.rmSync(root, { recursive: true, force: true });
console.log(failures === 0 ? "SMOKE PASSED" : `SMOKE FAILED (${failures})`);
process.exitCode = failures === 0 ? 0 : 1;
