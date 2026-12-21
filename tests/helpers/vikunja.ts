import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { BOARD_WRITE_TOKEN_PERMISSIONS } from "../../src/provisioning/bootstrap.js";
import { VIKUNJA_RELEASE } from "../../src/provisioning/plans.js";

/**
 * Disposable, loopback-only Vikunja v2.9.1 for the shared card suite (FR-08, TEST-03).
 *
 * Runs the pinned native executable (no Docker). The archive is read from
 * FABER_BOARD_VIKUNJA_ARCHIVE or the per-user test cache and is verified against
 * its pinned SHA-256 before extraction. The harness alone creates the test account,
 * project, view and buckets; Board itself only connects.
 */

/**
 * Test archives come from the shipped release plan, so the harness and Board share one
 * set of digests. Only platforms whose archive digest was cross-checked against both
 * official download sources are listed here.
 */
const TEST_PLATFORMS = ["darwin-arm64", "linux-x64", "linux-arm64"] as const;

export const PINNED: Record<string, { asset: string; binary: string; sha256: string }> = Object.fromEntries(
  TEST_PLATFORMS.flatMap((platform) => {
    const artifact = VIKUNJA_RELEASE.native[platform];
    return artifact === undefined ? [] : [[platform, { asset: artifact.asset, binary: artifact.binary, sha256: artifact.sha256 }]];
  }),
);

const REQUEST_TIMEOUT_MS = 10_000;
const READY_TIMEOUT_MS = 30_000;

export interface VikunjaApiResponse {
  readonly status: number;
  readonly json: unknown;
}

export interface DisposableVikunja {
  readonly baseUrl: string;
  readonly username: string;
  /** Short-lived login JWT for harness-only setup calls. */
  readonly adminToken: string;
  api(method: string, urlPath: string, body?: unknown, token?: string): Promise<VikunjaApiResponse>;
  createToken(title: string, permissions: Record<string, readonly string[]>): Promise<string>;
  createUser(username: string): Promise<{ id: number; token: string }>;
  stop(): Promise<void>;
}

export const WRITE_PERMISSIONS = BOARD_WRITE_TOKEN_PERMISSIONS;

export const READ_PERMISSIONS: Record<string, readonly string[]> = {
  other: ["user"],
  projects: ["read_all", "read_one", "projectusers", "views_buckets", "views_buckets_tasks"],
  projects_views: ["read_all", "read_one"],
  projects_views_tasks: ["read_all"],
  tasks: ["read", "read_all", "read_one"],
  tasks_assignees: ["read_all"],
  tasks_comments: ["read_all", "read_one"],
  labels: ["read_all", "read_one"],
  tasks_labels: ["read_all"],
};

export function resolveVikunjaArchive(): string | null {
  const entry = PINNED[`${process.platform}-${process.arch}`];
  if (entry === undefined) {
    return null;
  }
  const candidates = [
    process.env["FABER_BOARD_VIKUNJA_ARCHIVE"],
    path.join(os.homedir(), ".cache", "faber-board-test", "vikunja", entry.asset),
  ].filter((p): p is string => p !== undefined && p.length > 0);
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export function sha256File(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      server.close(() => {
        if (addr !== null && typeof addr === "object") {
          resolve(addr.port);
        } else {
          reject(new Error("no port"));
        }
      });
    });
    server.on("error", reject);
  });
}

/** Feed the password prompt over a local PTY so it never appears in process arguments. */
export function createUserViaPty(binary: string, config: string, username: string, password: string): void {
  const helper = [
    "import os, pty, select, sys, subprocess, time",
    "pw = sys.stdin.read().strip().encode('utf-8')",
    "master, slave = pty.openpty()",
    "proc = subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave, close_fds=True)",
    "os.close(slave)",
    "buf = b''",
    "stage = 0",
    "deadline = time.time() + 15",
    "while time.time() < deadline:",
    "    r, _, _ = select.select([master], [], [], 0.1)",
    "    if r:",
    "        try:",
    "            chunk = os.read(master, 4096)",
    "        except OSError:",
    "            break",
    "        if not chunk:",
    "            break",
    "        buf += chunk",
    "        if stage == 0 and b'Enter Password:' in buf:",
    "            os.write(master, pw + b'\\n'); stage = 1",
    "        elif stage == 1 and b'Confirm Password:' in buf:",
    "            os.write(master, pw + b'\\n'); stage = 2",
    "    if proc.poll() is not None:",
    "        break",
    "sys.exit(proc.wait(timeout=5))",
  ].join("\n");
  const res = spawnSync(
    "python3",
    ["-c", helper, binary, "--config", config, "user", "create", "-u", username, "-e", `${username}@localhost.invalid`],
    { input: password, encoding: "utf8", timeout: 30_000 },
  );
  if (res.status !== 0) {
    throw new Error(`vikunja user create failed with status ${String(res.status)}`);
  }
}

export async function stopProcess(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return;
  }
  const exited = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
  proc.kill("SIGTERM");
  const timer = setTimeout(() => proc.kill("SIGKILL"), 5000);
  await exited;
  clearTimeout(timer);
}

export interface VikunjaConfigOptions {
  readonly port: number;
  readonly dataDir: string;
  readonly filesDir: string;
  readonly logsDir: string;
  readonly enableRegistration?: boolean;
}

/** Isolated, loopback-only configuration with registration disabled by default. */
export function writeVikunjaConfig(config: string, o: VikunjaConfigOptions): void {
  const baseUrl = `http://127.0.0.1:${o.port}`;
  fs.writeFileSync(
    config,
    [
      "service:",
      `  secret: "${crypto.randomBytes(32).toString("hex")}"`,
      `  interface: "127.0.0.1:${o.port}"`,
      `  publicurl: "${baseUrl}"`,
      `  rootpath: "${o.dataDir}"`,
      `  enableregistration: ${o.enableRegistration === true ? "true" : "false"}`,
      "database:",
      '  type: "sqlite"',
      `  path: "${path.join(o.dataDir, "vikunja.db")}"`,
      "files:",
      `  basepath: "${o.filesDir}"`,
      "log:",
      `  path: "${o.logsDir}"`,
      '  standard: "off"',
      '  http: "off"',
      '  database: "off"',
      '  events: "off"',
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}

export async function startDisposableVikunja(archivePath: string): Promise<DisposableVikunja> {
  const entry = PINNED[`${process.platform}-${process.arch}`];
  if (entry === undefined) {
    throw new Error(`No pinned Vikunja artifact for ${process.platform}-${process.arch}`);
  }
  if (sha256File(archivePath) !== entry.sha256) {
    throw new Error("Vikunja archive SHA-256 does not match the pinned digest");
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faber-board-vikunja-"));
  fs.chmodSync(root, 0o700);
  const dirs = ["bin", "data", "files", "logs"].map((d) => path.join(root, d));
  for (const dir of dirs) fs.mkdirSync(dir, { mode: 0o700 });
  const [binDir, dataDir, filesDir, logsDir] = dirs as [string, string, string, string];

  let serverProc: ChildProcess | null = null;
  try {
    const unzip = spawnSync("unzip", ["-q", "-o", archivePath, "-d", binDir], { timeout: 120_000 });
    if (unzip.status !== 0) throw new Error("unzip failed");
    const binary = path.join(binDir, entry.binary);

    const port = await freePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const config = path.join(root, "config.yml");
    writeVikunjaConfig(config, { port, dataDir, filesDir, logsDir });

    if (spawnSync(binary, ["--config", config, "migrate"], { timeout: 60_000 }).status !== 0) {
      throw new Error("vikunja migrate failed");
    }

    const passwords = new Map<string, string>();
    const addUser = (username: string): string => {
      const password = `${crypto.randomBytes(18).toString("base64url")}!A1`;
      createUserViaPty(binary, config, username, password);
      passwords.set(username, password);
      return password;
    };
    const username = "boarddev";
    addUser(username);

    const started = spawn(binary, ["--config", config, "web"], { stdio: "ignore" });
    serverProc = started;

    const api = async (
      method: string,
      urlPath: string,
      body?: unknown,
      token?: string,
    ): Promise<VikunjaApiResponse> => {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token !== undefined) headers["Authorization"] = `Bearer ${token}`;
      const res = await fetch(`${baseUrl}/api/v1${urlPath}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
      return { status: res.status, json };
    };

    const deadline = Date.now() + READY_TIMEOUT_MS;
    for (;;) {
      try {
        if ((await api("GET", "/info")).status === 200) break;
      } catch {
        // still starting
      }
      if (Date.now() > deadline) throw new Error("Vikunja did not become ready");
      await new Promise((r) => setTimeout(r, 200));
    }

    const login = async (name: string): Promise<string> => {
      const res = await api("POST", "/login", { username: name, password: passwords.get(name), long_token: true });
      const token = (res.json as { token?: string } | null)?.token;
      if (res.status !== 200 || token === undefined) throw new Error(`login failed for ${name}`);
      return token;
    };
    const adminToken = await login(username);

    const createTokenFor = async (
      jwt: string,
      title: string,
      permissions: Record<string, readonly string[]>,
    ): Promise<string> => {
      const expires = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const res = await api("PUT", "/tokens", { title, permissions, expires_at: expires }, jwt);
      const token = (res.json as { token?: string } | null)?.token;
      if (res.status !== 201 || token === undefined) {
        throw new Error(`token creation failed (${res.status}): ${JSON.stringify(res.json)}`);
      }
      return token;
    };

    return {
      baseUrl,
      username,
      adminToken,
      api,
      createToken: (title, permissions) => createTokenFor(adminToken, title, permissions),
      async createUser(name: string) {
        addUser(name);
        const jwt = await login(name);
        const me = await api("GET", "/user", undefined, jwt);
        const id = (me.json as { id: number }).id;
        return { id, token: await createTokenFor(jwt, `${name}-write`, WRITE_PERMISSIONS) };
      },
      async stop() {
        await stopProcess(started);
        fs.rmSync(root, { recursive: true, force: true });
      },
    };
  } catch (err: unknown) {
    if (serverProc !== null) await stopProcess(serverProc);
    fs.rmSync(root, { recursive: true, force: true });
    throw err;
  }
}
