import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { promisify } from "node:util";
import { runVikunjaConnectCommand } from "../../src/commands/connect-vikunja.js";
import { runInitCommand } from "../../src/commands/init.js";
import { resolveBoardPaths } from "../../src/config/paths.js";
import { loadBoardConfig, saveBoardConfig } from "../../src/config/store.js";
import { createDisposableHome, type DisposableHome } from "./disposable.js";
import { WRITE_PERMISSIONS, type DisposableVikunja } from "./vikunja.js";

/**
 * Boards under test for the shared card suite (FR-08, AC-44). Each board lives in its
 * own disposable home; Vikunja boards get their own fresh project.
 */

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve("dist/cli.js");

export interface BoardUnderTest {
  readonly provider: "sqlite" | "vikunja" | "github";
  readonly home: DisposableHome;
  readonly projectKey: string;
  readonly identity: string;
  readonly vikunja?: VikunjaProjectFixture;
  /** Wait until lists show earlier changes; only for a service whose lists lag. */
  readonly settleLists?: () => Promise<void>;
  cleanup(): Promise<void>;
}

export interface VikunjaProjectFixture {
  readonly projectId: number;
  readonly viewId: number;
  readonly buckets: Readonly<Record<string, number>>;
  readonly token: string;
}

let projectCounter = 0;

export async function runCli(
  args: readonly string[],
  home: DisposableHome,
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: home.rootDir,
      env: { ...home.env, ...extraEnv },
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const execErr = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: execErr.stdout ?? "", stderr: execErr.stderr ?? "", exitCode: typeof execErr.code === "number" ? execErr.code : 1 };
  }
}

/** SQLite board with `waiting_release` unmapped, matching the Vikunja fixture. */
export async function createSqliteBoard(): Promise<BoardUnderTest> {
  const home = await createDisposableHome();
  const init = await runInitCommand({
    profileName: "dev",
    identity: "dev-one",
    access: "write",
    projectKey: "SUITE",
    pathOptions: { env: home.env },
  });
  assert.equal(init.preview, false);
  const configFile = resolveBoardPaths({ env: home.env }).configFile;
  const config = await loadBoardConfig(configFile);
  assert.ok(config !== null);
  const profile = config.profiles["dev"];
  assert.ok(profile !== undefined);
  const { waiting_release: _drop, ...mapping } = profile.stageMapping;
  await saveBoardConfig(configFile, { ...config, profiles: { dev: { ...profile, stageMapping: mapping } } });
  return { provider: "sqlite", home, projectKey: "SUITE", identity: "dev-one", cleanup: () => home.cleanup() };
}

/** Harness-only setup: a fresh project whose Kanban view has Review and Cancelled buckets. */
export async function createVikunjaProject(
  v: DisposableVikunja,
  extraBuckets: readonly string[] = [],
): Promise<VikunjaProjectFixture> {
  projectCounter += 1;
  const identifier = `S${projectCounter}`;
  const created = await v.api("PUT", "/projects", { title: `Suite ${projectCounter}`, identifier }, v.adminToken);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const projectId = (created.json as { id: number }).id;
  const views = (await v.api("GET", `/projects/${projectId}/views`, undefined, v.adminToken)).json as {
    id: number;
    view_kind: string;
  }[];
  const kanban = views.find((view) => view.view_kind === "kanban");
  assert.ok(kanban !== undefined);
  for (const title of ["Review", "Cancelled", ...extraBuckets]) {
    const res = await v.api("PUT", `/projects/${projectId}/views/${kanban.id}/buckets`, { title }, v.adminToken);
    assert.equal(res.status, 201, JSON.stringify(res.json));
  }
  const bucketList = (await v.api("GET", `/projects/${projectId}/views/${kanban.id}/buckets`, undefined, v.adminToken))
    .json as { id: number; title: string }[];
  const buckets = Object.fromEntries(bucketList.map((b) => [b.title, b.id]));
  const token = await v.createToken(`suite-${projectCounter}`, WRITE_PERMISSIONS);
  return { projectId, viewId: kanban.id, buckets, token };
}

export async function createVikunjaBoard(v: DisposableVikunja): Promise<BoardUnderTest> {
  const home = await createDisposableHome();
  const fixture = await createVikunjaProject(v);
  const result = await runVikunjaConnectCommand({
    baseUrl: v.baseUrl,
    project: String(fixture.projectId),
    readToken: async () => fixture.token,
    profileName: "dev",
    access: "write",
    pathOptions: { env: home.env },
  });
  assert.equal(result.preview, false);
  assert.ok(!result.preview && result.stageMapping.waiting_release === undefined);
  return {
    provider: "vikunja",
    home,
    projectKey: result.preview ? "" : result.projectKey,
    identity: v.username,
    vikunja: fixture,
    cleanup: () => home.cleanup(),
  };
}

export interface RecordingProxy {
  readonly url: string;
  readonly requests: { method: string; path: string }[];
  close(): Promise<void>;
}

/** Loopback proxy recording every request Board sends to Vikunja (AC-90). */
export interface ProxyOptions {
  /** Listen on this loopback port instead of an ephemeral one. */
  readonly port?: number;
  /** Answer HTTP 500 once for the first request matching this predicate (fault injection). */
  readonly failOnce?: (method: string, path: string) => boolean;
  /** Runs before each request is passed on, to change Vikunja behind Board's back. */
  readonly onRequest?: (method: string, path: string) => Promise<void>;
}

export async function startRecordingProxy(targetBaseUrl: string, options: ProxyOptions = {}): Promise<RecordingProxy> {
  const requests: { method: string; path: string }[] = [];
  let failed = false;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({ method: req.method ?? "", path: req.url ?? "" });
      if (!failed && options.failOnce?.(req.method ?? "", req.url ?? "") === true) {
        failed = true;
        res.writeHead(500, { "content-type": "application/json" });
        res.end('{"message":"injected failure"}');
        return;
      }
      const headers: Record<string, string> = {};
      for (const name of ["authorization", "content-type", "accept"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      (options.onRequest?.(req.method ?? "", req.url ?? "") ?? Promise.resolve())
        .then(() => fetch(`${targetBaseUrl}${req.url ?? ""}`, {
          method: req.method ?? "GET",
          headers,
          ...(body !== undefined && req.method !== "GET" ? { body } : {}),
        }))
        .then(async (upstream) => {
          const outHeaders: Record<string, string> = { "content-type": upstream.headers.get("content-type") ?? "application/json" };
          const pages = upstream.headers.get("x-pagination-total-pages");
          if (pages !== null) outHeaders["x-pagination-total-pages"] = pages;
          res.writeHead(upstream.status, outHeaders);
          res.end(Buffer.from(await upstream.arrayBuffer()));
        })
        .catch(() => {
          res.writeHead(502);
          res.end();
        });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
