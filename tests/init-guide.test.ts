import * as assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { createVikunjaProject, startRecordingProxy } from "./helpers/boards.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { resolveVikunjaArchive, startDisposableVikunja } from "./helpers/vikunja.js";

const PTY_DRIVER = String.raw`
import errno, json, os, pty, select, subprocess, sys, time

steps = json.load(sys.stdin)
master, slave = pty.openpty()
child = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave)
os.close(slave)
output = b""
start = 0
deadline = time.monotonic() + 25
try:
    while time.monotonic() < deadline:
        ready, _, _ = select.select([master], [], [], 0.1)
        if not ready:
            continue
        try:
            data = os.read(master, 8192)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not data:
            break
        output += data
        if steps and steps[0][0].encode() in output[start:]:
            _, answer = steps.pop(0)
            start = len(output)
            os.write(master, answer.encode())
    if steps or child.poll() is None and time.monotonic() >= deadline:
        missing = steps[0][0] if steps else "process exit"
        raise RuntimeError("CLI did not reach " + missing)
    print(json.dumps({"status": child.wait(timeout=3), "output": output.decode(errors="replace")}))
finally:
    if child.poll() is None:
        child.kill()
        child.wait()
    os.close(master)
`;

function runGuide(home: DisposableHome, steps: readonly (readonly [string, string])[], flags: readonly string[] = []) {
  return new Promise<{ status: number; output: string }>((resolve, reject) => {
    const cli = path.resolve("dist/cli.js");
    const child = spawn("python3", ["-c", PTY_DRIVER, process.execPath, cli, "init", ...flags], {
      cwd: home.rootDir, env: home.env, stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    let error = "";
    child.stdout.setEncoding("utf8").on("data", (value: string) => { output += value; });
    child.stderr.setEncoding("utf8").on("data", (value: string) => { error += value; });
    child.once("error", reject);
    child.once("close", (status) => {
      if (status !== 0) reject(new Error(error));
      else resolve(JSON.parse(output) as { status: number; output: string });
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(steps));
  });
}

const noPty = process.platform === "win32" ? "POSIX PTY required" : false;

it("AC-139, AC-155: bare terminal init defaults to a persistent SQLite board", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    const result = await runGuide(home, [
      ["Choose a provider", "\r"], ["Profile [", "\r"], ["Access (read/write)", "\r"],
      ["MCP clients (", "\r"], ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 0, result.output);
    const locations = resolveBoardPaths({ env: home.env });
    const config = await loadBoardConfig(locations.configFile);
    assert.equal(config?.activeProfile, "local-sqlite");
    assert.equal(config?.profiles["local-sqlite"]?.projectKey, "PERSONAL");
    assert.equal(config?.profiles["local-sqlite"]?.access, "read");
    await fs.access(locations.defaultDatabaseFile);
    assert.match(result.output, /Next: faber-board doctor\s+faber-board list\s+faber-board mcp register/);
  } finally {
    await home.cleanup();
  }
});

it("AC-148, AC-149, AC-169, AC-170: cancelling or declining writes nothing and reports once", { skip: noPty }, async () => {
  for (const answer of ["\u0003", "\u0004", "\r"]) {
    const home = await createDisposableHome();
    try {
      const result = await runGuide(home, [
        ["Choose a provider", "\r"], ["MCP clients (", "codex\r"], ["Apply this setup", answer],
      ], ["--profile", "test", "--access", "write"]);
      assert.equal(result.status, 1, result.output);
      assert.equal(result.output.match(/Setup cancelled/g)?.length, 1);
      assert.deepEqual(await fs.readdir(home.rootDir), []);
    } finally {
      await home.cleanup();
    }
  }
});

it("AC-164, AC-168, AC-175, AC-176, AC-182: a selected client can fail without losing the active board", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    const configDir = path.join(home.rootDir, "codex");
    const file = path.join(configDir, "config.toml");
    home.env["CODEX_HOME"] = configDir;
    await fs.mkdir(configDir);
    const original = "[malformed";
    await fs.writeFile(file, original);
    const result = await runGuide(home, [["Choose a provider", "\r"], ["Apply this setup", "y\r"]], [
      "--profile", "custom", "--access", "write", "--mcp-client", "codex",
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Profile: custom \| Access: write/);
    assert.ok(result.output.includes(file));
    assert.match(result.output, /codex: registration failed/);
    assert.match(result.output, /faber-board mcp register --client codex --profile custom --access write/);
    assert.equal((await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile))?.activeProfile, "custom");
    assert.equal(await fs.readFile(file, "utf8"), original);
  } finally {
    await home.cleanup();
  }
});

it("AC-154: init help lists all setup flags without starting setup", async () => {
  const home = await createDisposableHome();
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [path.resolve("dist/cli.js"), "init", "--help"], {
      cwd: home.rootDir, env: home.env,
    });
    assert.match(stdout, /^Usage: faber-board init/);
    for (const flag of ["provider", "profile", "access", "project", "identity", "url", "view", "project-key",
      "map", "install", "port", "mcp-client", "preview", "yes", "json", "help"]) {
      assert.ok(stdout.includes(`--${flag}`), `missing --${flag}`);
    }
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  } finally {
    await home.cleanup();
  }
});

it("AC-161: EOF at the hidden credential prompt cancels before writing", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    const result = await runGuide(home, [
      ["Choose a provider", "2\r"], ["Vikunja URL", "http://127.0.0.1:1\r"], ["input hidden", "\u0004"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.equal(result.output.match(/Setup cancelled/g)?.length, 1);
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  } finally {
    await home.cleanup();
  }
});

const archive = resolveVikunjaArchive();
it("AC-140, AC-142, AC-146, AC-177: terminal init discovers and connects to disposable Vikunja", {
  skip: noPty || (archive === null ? "pinned Vikunja archive not found" : false),
  timeout: 120_000,
}, async () => {
  assert.ok(archive);
  const vikunja = await startDisposableVikunja(archive);
  const home = await createDisposableHome();
  try {
    const project = await createVikunjaProject(vikunja);
    const proxy = await startRecordingProxy(vikunja.baseUrl);
    try {
      home.env["FABER_BOARD_VIKUNJA_TOKEN"] = "unused-environment-token";
      const result = await runGuide(home, [
        ["Choose a provider", "2\r"], ["Vikunja URL", `${proxy.url}\r`], ["input hidden", `${project.token}\r`],
        ["Project ID", `${project.projectId}\r`], ["Kanban view ID", "\r"],
        ["Override stage=", "\r"], ["Project key [", "\r"], ["Profile [", "\r"],
        ["Access (read/write)", "\r"], ["MCP clients (", "\r"], ["Apply this setup", "yes\r"],
      ]);
      assert.ok(!result.output.includes(project.token), "the token is never echoed");
      assert.equal(result.status, 0, result.output);
      assert.ok(proxy.requests.every(({ method }) => method === "GET"));
      assert.ok(proxy.requests.some(({ path: requestPath }) => requestPath === "/api/v1/projects?page=1&per_page=50"));
      const config = await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile);
      assert.equal(config?.activeProfile, "vikunja");
      assert.equal(config?.profiles["vikunja"]?.remoteProjectId, project.projectId);
      assert.equal(config?.profiles["vikunja"]?.access, "read");
    } finally {
      await proxy.close();
    }
  } finally {
    await home.cleanup();
    await vikunja.stop();
  }
});
