import * as assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { runVikunjaConnectCommand } from "../src/commands/connect-vikunja.js";
import { loadCredential } from "../src/config/credentials.js";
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
            _, answer, *write = steps.pop(0)
            if write:
                with open(write[0], "w") as file:
                    file.write(write[1])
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

/** A step answers a prompt, optionally rewriting a file just before the answer is sent. */
type Step = readonly [prompt: string, answer: string, file?: string, content?: string];

function runGuide(home: DisposableHome, steps: readonly Step[], flags: readonly string[] = []) {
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
    child.stdin.end(JSON.stringify(steps.map((step) => step.filter((part) => part !== undefined))));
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
        ["Profile [", "\r"], ["Access (read/write)", "\r"],
        ["Override stage=", "\r"], ["Project key [", "\r"], ["MCP clients (", "\r"], ["Apply this setup", "yes\r"],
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

const SAVED_TOKEN = "saved-token-value";
const NEW_TOKEN = "new-token-value";

async function startFakeVikunja() {
  const state = {
    pages: [[{ id: 3, title: "Work", identifier: "" }, { id: 4, title: "Other", identifier: "" }]],
    views: new Map([[3, [{ id: 7, title: "Kanban", view_kind: "kanban", done_bucket_id: 11 }]],
      [4, [{ id: 17, title: "Kanban", view_kind: "kanban", done_bucket_id: 0 }]]]),
    buckets: [
      { id: 8, title: "To-Do" }, { id: 9, title: "Icebox" }, { id: 10, title: "Soon" },
      { id: 11, title: "Done" }, { id: 12, title: "Doing" },
    ],
    bucketReads: 0,
    onBucketRead: async (_read: number): Promise<void> => {},
  };
  const server = createServer((request, response) => {
    void (async () => {
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(JSON.stringify(body));
      };
      const token = request.headers.authorization?.replace("Bearer ", "");
      if (token !== SAVED_TOKEN && token !== NEW_TOKEN) return send(401, { message: "invalid token" });
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const [, , , , projectId, views, , buckets] = url.pathname.split("/");
      if (url.pathname === "/api/v1/user") return send(200, { id: 1, username: "owner" });
      if (url.pathname === "/api/v1/projects") {
        return send(200, state.pages[Number(url.searchParams.get("page") ?? 1) - 1] ?? [],
          { "x-pagination-total-pages": String(state.pages.length) });
      }
      if (buckets === "buckets") {
        await state.onBucketRead(state.bucketReads += 1);
        return send(200, state.buckets);
      }
      if (views === "views") return send(200, state.views.get(Number(projectId)) ?? []);
      const project = state.pages.flat().find((entry) => String(entry.id) === projectId);
      return project === undefined ? send(404, {}) : send(200, project);
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async close(): Promise<void> {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

type FakeVikunja = Awaited<ReturnType<typeof startFakeVikunja>>;

async function withFake(run: (fake: FakeVikunja, home: DisposableHome) => Promise<void>): Promise<void> {
  const fake = await startFakeVikunja();
  const home = await createDisposableHome();
  try {
    await run(fake, home);
  } finally {
    await fake.close();
    await home.cleanup();
  }
}

async function guideAndCheckTokens(home: DisposableHome, steps: readonly Step[]) {
  const result = await runGuide(home, steps);
  assert.ok(!result.output.includes(SAVED_TOKEN) && !result.output.includes(NEW_TOKEN), "the token is never echoed");
  return result;
}

/** Save a write connection whose key and mapping differ from the guide's suggestions. */
async function saveConnection(fake: FakeVikunja, home: DisposableHome) {
  await runVikunjaConnectCommand({
    baseUrl: fake.url, readToken: async () => SAVED_TOKEN, project: "3", viewId: 7, profileName: "vikunja",
    projectKey: "WORK", access: "write", mappings: { backlog: "9", ready: "10" }, pathOptions: { env: home.env },
  });
  fake.state.bucketReads = 0;
  const locations = resolveBoardPaths({ env: home.env });
  const config = await loadBoardConfig(locations.configFile);
  const profile = config?.profiles["vikunja"];
  assert.ok(config && profile?.credentialRef);
  return { locations, config, profile, credentialRef: profile.credentialRef };
}

const connectSteps = (url: string, token = NEW_TOKEN): readonly Step[] => [
  ["Choose a provider", "2\r"], ["Vikunja URL", `${url}\r`], ["input hidden", `${token}\r`],
];
const selectSteps: readonly Step[] = [["Project ID", "3\r"], ["Kanban view ID", "\r"]];
const profileSteps: readonly Step[] = [["Profile [", "\r"], ["Access (read/write)", "\r"]];
const defaultSteps: readonly Step[] = [["Override stage=", "\r"], ["Project key [", "\r"], ["MCP clients (", "\r"]];
const quitSteps: readonly Step[] = [["Choose a provider", "quit\r"]];

it("AC-160, AC-183, AC-184: reconnect defaults keep write access, key and mapping", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Project key \[WORK\]/);
    assert.ok(!result.output.includes("Changes to the saved profile"));
    const profile = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"];
    assert.equal(profile?.access, "write");
    assert.equal(profile?.projectKey, "WORK");
    assert.deepEqual(profile?.stageMapping, saved.profile.stageMapping);
  });
});

it("AC-186, AC-187, AC-188: the summary shows a changed key, bucket and removed bucket", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    fake.state.buckets = fake.state.buckets.filter((bucket) => bucket.id !== 9);
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps,
      ["Override stage=", "ready=12\r"], ["Override stage=", "\r"], ["Project key [", "NEXT\r"],
      ["MCP clients (", "\r"], ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Project key: WORK → NEXT/);
    assert.match(result.output, /ready: Soon \(#10\) → Doing \(#12\)/);
    assert.match(result.output, /backlog: bucket #9 → To-Do \(#8\)/);
    assert.ok(!/done: Done \(#11\) →/.test(result.output), "unchanged stages are not reported");
    const profile = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"];
    assert.equal(profile?.projectKey, "NEXT");
    assert.equal(profile?.stageMapping["ready"], "12");
    assert.equal(profile?.stageMapping["backlog"], "8");
  });
});

it("AC-185: a saved profile for another project keeps the suggestions", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ["Project ID", "4\r"], ["Kanban view ID", "\r"], ...profileSteps, ...defaultSteps,
      ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Project key: WORK → VK4/);
    assert.match(result.output, /backlog: bucket #9 → To-Do \(#8\)/);
    const profile = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"];
    assert.equal(profile?.projectKey, "VK4");
    assert.equal(profile?.stageMapping["ready"], undefined);
  });
});

it("AC-163: a profile changed while the summary is shown is not overwritten", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const changed = JSON.stringify({ ...saved.config, profiles: { vikunja: { ...saved.profile, projectKey: "ELSE" } } });
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps,
      ["Apply this setup", "y\r", saved.locations.configFile, changed],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /CONFLICT.*confirmed setup plan changed/);
    assert.equal(await fs.readFile(saved.locations.configFile, "utf8"), changed);
    assert.deepEqual(await fs.readdir(saved.locations.credentialsDir), [`${saved.credentialRef}.secret`]);
  });
});

it("AC-172, AC-173: failed activation removes only the newly staged token", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const changed = JSON.stringify({ ...saved.config, profiles: { vikunja: { ...saved.profile, projectKey: "ELSE" } } });
    // The second bucket read is the verification after confirmation.
    fake.state.onBucketRead = async (read) => {
      if (read === 2) await fs.writeFile(saved.locations.configFile, changed);
    };
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /profile changed while Board was configuring it/);
    assert.equal(await fs.readFile(saved.locations.configFile, "utf8"), changed);
    assert.deepEqual(await fs.readdir(saved.locations.credentialsDir), [`${saved.credentialRef}.secret`]);
    assert.equal(await loadCredential(saved.locations.credentialsDir, saved.credentialRef), SAVED_TOKEN);
  });
});

it("AC-174: a mapped bucket changed after the summary stops activation", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    fake.state.onBucketRead = async (read) => {
      if (read === 2) fake.state.buckets = fake.state.buckets.filter((bucket) => bucket.id !== 12);
    };
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /CONFLICT.*confirmed setup plan changed/);
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  });
});

it("AC-178: a rejected token explains how to retry", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const result = await guideAndCheckTokens(home, [...connectSteps(fake.url, "wrong-token"), ...quitSteps]);
    assert.equal(result.status, 1, result.output);
    assert.ok(!result.output.includes("wrong-token"));
    assert.match(result.output, /Vikunja rejected the credentials.*choose existing Vikunja again to retry/);
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  });
});

it("AC-179, AC-180: another project and another key can be chosen", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    fake.state.views.set(4, []);
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ["Project ID", "4\r"], ...selectSteps, ...profileSteps,
      ["Override stage=", "\r"], ["Project key [", "BAD KEY\r"], ["Project key [", "GOOD\r"],
      ["MCP clients (", "\r"], ["Apply this setup", "y\r"],
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /no Kanban view\. Choose another project/);
    assert.match(result.output, /Use 1–16 letters and digits/);
    const config = await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile);
    assert.equal(config?.profiles["vikunja"]?.remoteProjectId, 3);
    assert.equal(config?.profiles["vikunja"]?.projectKey, "GOOD");
  });
});

const favorites = { id: -1, title: "Favorites", identifier: "" };
const filter = { id: -2, title: "My filter", identifier: "" };

it("AC-166, AC-181, AC-189: an empty or filter-only project list offers a way out", { skip: noPty }, async () => {
  for (const projects of [[], [favorites, filter]]) {
    await withFake(async (fake, home) => {
      fake.state.pages = [projects];
      const result = await guideAndCheckTokens(home, [...connectSteps(fake.url), ["[back/quit]", "quit\r"]]);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, /No accessible Vikunja projects\. Ask the operator for access/);
      assert.ok(!result.output.includes("My filter"));
      assert.deepEqual(await fs.readdir(home.rootDir), []);
    });
  }
});

it("AC-189: saved filters are neither listed nor selectable and do not block paging", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    fake.state.pages = [[favorites, filter], [filter, ...(fake.state.pages[0] ?? [])]];
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ["Project ID or next", "next\r"], ["Project ID", "-2\r"],
      ["Project ID", "\u0003"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /3: Work/);
    assert.match(result.output, /Choose a listed project ID/);
    assert.ok(!result.output.includes("My filter") && !result.output.includes("Favorites"));
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  });
});

it("AC-190: unsupported credential storage is reported before the token prompt", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    home.env["NODE_OPTIONS"] = "--import=data:text/javascript,Object.defineProperty(process,'platform',{value:'win32'})";
    const result = await runGuide(home, [["Choose a provider", "2\r"], ["Choose a provider", "quit\r"]]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Connecting an existing Vikunja is unavailable on this platform/);
    assert.ok(!result.output.includes("Vikunja URL") && !result.output.includes("input hidden"));
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  } finally {
    await home.cleanup();
  }
});

it("AC-191: MCP registration help lists its options without reading configuration", async () => {
  const home = await createDisposableHome();
  try {
    const { configDir, configFile } = resolveBoardPaths({ env: home.env });
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(configFile, "not json");
    for (const help of ["--help", "-h"]) {
      const { stdout } = await promisify(execFile)(process.execPath, [path.resolve("dist/cli.js"), "mcp", "register", help], {
        cwd: home.rootDir, env: home.env,
      });
      assert.match(stdout, /^Usage: faber-board mcp register/);
      for (const flag of ["client", "profile", "access", "preview", "json"]) {
        assert.ok(stdout.includes(`--${flag}`), `missing --${flag}`);
      }
    }
    assert.equal(await fs.readFile(configFile, "utf8"), "not json");
    assert.deepEqual(await fs.readdir(home.rootDir), ["board-home"]);
  } finally {
    await home.cleanup();
  }
});
