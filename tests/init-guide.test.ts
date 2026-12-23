import * as assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { it } from "node:test";
import { promisify, stripVTControlCharacters } from "node:util";
import { runVikunjaConnectCommand } from "../src/commands/connect-vikunja.js";
import { runListCommand } from "../src/commands/tasks.js";
import { loadCredential } from "../src/config/credentials.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig, saveBoardConfig } from "../src/config/store.js";
import { createVikunjaProject, startRecordingProxy } from "./helpers/boards.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { resolveVikunjaArchive, startDisposableVikunja } from "./helpers/vikunja.js";

const PTY_DRIVER = String.raw`
import errno, fcntl, json, os, pty, select, struct, subprocess, sys, termios, time

request = json.load(sys.stdin)
steps = request["steps"]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", request["rows"], request["columns"], 0, 0))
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
        while steps and steps[0][0].encode() in output[start:]:
            prompt, answer, *write = steps.pop(0)
            if write:
                with open(write[0], "w") as file:
                    file.write(write[1])
            # A step that only waits must not skip a prompt that arrived in the same read.
            start = len(output) if answer else output.index(prompt.encode(), start) + len(prompt.encode())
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

const DOWN = "\u001b[B";
const UP = "\u001b[A";
const ESC = "\u001b";

/** A step answers a prompt, optionally rewriting a file just before the answer is sent. */
type Step = readonly [prompt: string, answer: string, file?: string, content?: string];

function runGuide(home: DisposableHome, steps: readonly Step[], flags: readonly string[] = [], size = { rows: 60, columns: 200 }) {
  return new Promise<{ status: number; output: string; raw: string }>((resolve, reject) => {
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
      else {
        const result = JSON.parse(output) as { status: number; output: string };
        resolve({ ...result, raw: result.output, output: stripVTControlCharacters(result.output) });
      }
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify({ ...size, steps: steps.map((step) => step.filter((part) => part !== undefined)) }));
  });
}

const APPLY: Step = ["Apply this setup?", `${DOWN}\r`];
const noPty = process.platform === "win32" ? "POSIX PTY required" : false;

it("AC-139, AC-155: bare terminal init defaults to a persistent SQLite board", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    const result = await runGuide(home, [
      ["Where should", "\r"], ["Profile name", "\r"], ["Access", "\r"],
      ["MCP clients to connect", "\r"], APPLY,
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
        ["Where should", "\r"], ["MCP clients to connect", `${DOWN} \r`], ["Pins to turn on", "\r"], ["Apply this setup?", answer],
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
    const result = await runGuide(home, [["Where should", "\r"], APPLY], [
      "--profile", "custom", "--access", "write", "--mcp-client", "codex",
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /custom, write access/);
    assert.ok(result.output.includes(file));
    assert.match(result.output, /codex: registration failed/);
    assert.match(result.output, /faber-board mcp register --client codex --profile custom --access write/);
    assert.equal((await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile))?.activeProfile, "custom");
    assert.equal(await fs.readFile(file, "utf8"), original);
  } finally {
    await home.cleanup();
  }
});

const claudePins = (home: DisposableHome) => path.join(home.rootDir, ".claude", "CLAUDE.md");
const codexPins = (home: DisposableHome) => path.join(home.rootDir, ".codex", "AGENTS.md");
const pinIds = async (file: string) => [...(await fs.readFile(file, "utf8").catch(() => "")).matchAll(/^- \[([a-z-]+)\]/gm)].map((match) => match[1]);
/** The marked entries of the pins screen as it was first drawn. */
const drawnPins = (output: string, mark: string) => {
  const screen = output.slice(output.indexOf("Pins to turn on"), output.indexOf("move · Space toggle · A all or none"));
  return [...screen.matchAll(/\[(.)\] ([a-z-]+)/g)].filter((match) => match[1] === mark).map((match) => match[2]);
};
const setupFlags = (access: string, ...clients: string[]) => ["--profile", "test", "--access", access, ...clients.flatMap((client) => ["--mcp-client", client])];
const SIX = ["start", "pause", "finish", "waiting", "close", "epic"];
const board = (home: DisposableHome, ...args: string[]) => promisify(execFile)(process.execPath, [path.resolve("dist/cli.js"), ...args], { cwd: home.rootDir, env: home.env });

async function withHome(run: (home: DisposableHome) => Promise<void>): Promise<void> {
  const home = await createDisposableHome();
  try {
    await run(home);
  } finally {
    await home.cleanup();
  }
}

it("PIN-15, PIN-20: a new tool with write access starts with the six default pins; declining writes nothing", { skip: noPty }, async () => {
  await withHome(async (home) => {
    const steps: Step[] = [["Where should", "\r"], ["Pins to turn on", "\r"]];
    const declined = await runGuide(home, [...steps, ["Apply this setup?", "\r"]], setupFlags("write", "claude-code"));
    assert.equal(declined.status, 1, declined.output);
    assert.deepEqual(drawnPins(declined.output, "x"), SIX);
    assert.match(declined.output, /Workflow pins +Claude Code: start, pause, finish, waiting, close, epic +\S+CLAUDE\.md/);
    assert.deepEqual(await fs.readdir(home.rootDir), []);

    const applied = await runGuide(home, [...steps, APPLY], setupFlags("write", "claude-code"));
    assert.equal(applied.status, 0, applied.output);
    assert.deepEqual(await pinIds(claudePins(home)), SIX);
  });
});

it("PIN-16, PIN-55: clearing all writes no block, and a repeated setup keeps everything off", { skip: noPty }, async () => {
  await withHome(async (home) => {
    const cleared = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", "aa\r"], APPLY], setupFlags("write", "claude-code", "codex"));
    assert.equal(cleared.status, 0, cleared.output);
    const repeated = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", "\r"], APPLY], setupFlags("write", "claude-code"));
    assert.equal(repeated.status, 0, repeated.output);
    assert.deepEqual(drawnPins(repeated.output, "x"), []);
    for (const file of [claudePins(home), codexPins(home)]) await assert.rejects(() => fs.access(file));
  });
});

it("PIN-17: read access selects nothing and says why", { skip: noPty }, async () => {
  await withHome(async (home) => {
    const result = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", "\r"], APPLY], setupFlags("read", "claude-code"));
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(drawnPins(result.output, "x"), []);
    assert.match(result.output, /Agents cannot move cards with read access/);
    await assert.rejects(() => fs.access(claudePins(home)));
  });
});

it("PIN-18, PIN-56: tools that differ keep their own setting until the pin is changed", { skip: noPty }, async () => {
  await withHome(async (home) => {
    await board(home, "init", "--access", "write", "--profile", "test", "--mcp-client", "claude-code", "--mcp-client", "codex", "--pins", "default");
    await board(home, "pins", "off", "close", "--client", "codex");
    await board(home, "pins", "on", "next", "--client", "codex");
    const files = [claudePins(home), codexPins(home)] as const;
    const before = await Promise.all(files.map((file) => fs.readFile(file, "utf8")));

    const flags = setupFlags("write", "claude-code", "codex");
    const untouched = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", "\r"], APPLY], flags);
    assert.equal(untouched.status, 0, untouched.output);
    assert.deepEqual(drawnPins(untouched.output, "~"), ["close", "next"]);
    assert.match(untouched.output, /close .*\(now on only in Claude Code\)/);
    assert.deepEqual(await Promise.all(files.map((file) => fs.readFile(file, "utf8"))), before);

    const changed = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", `${DOWN.repeat(4)} \r`], APPLY], flags);
    assert.equal(changed.status, 0, changed.output);
    assert.deepEqual(await pinIds(files[0]), SIX);
    assert.deepEqual(await pinIds(files[1]), [...SIX, "next"]);
  });
});

it("PIN-19: without an AI tool the pins screen does not appear", { skip: noPty }, async () => {
  await withHome(async (home) => {
    const result = await runGuide(home, [["Where should", "\r"], ["MCP clients to connect", "\r"], APPLY], setupFlags("write"));
    assert.equal(result.status, 0, result.output);
    assert.ok(!result.output.includes("Pins to turn on"));
  });
});

it("PIN-13, PIN-14: guided setup finishes the other tool and fails for a damaged block", { skip: noPty }, async () => {
  await withHome(async (home) => {
    const damaged = "<!-- faber-board:pins:start -->\n";
    await fs.mkdir(path.dirname(codexPins(home)));
    await fs.writeFile(codexPins(home), damaged);
    const result = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", "\r"], APPLY], setupFlags("write", "claude-code", "codex"));
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Pins: failed for Codex\.[^]*damaged[^]*--client codex/);
    assert.deepEqual(await pinIds(claudePins(home)), SIX);
    assert.equal(await fs.readFile(codexPins(home), "utf8"), damaged);
  });
});

it("PIN-14: when registration fails, the retry command keeps the chosen pins", { skip: noPty || (process.getuid?.() === 0 ? "root ignores file modes" : false) }, async () => {
  await withHome(async (home) => {
    const configDir = path.join(home.rootDir, ".codex");
    await fs.mkdir(configDir, { mode: 0o500 });
    const result = await runGuide(home, [["Where should", "\r"], ["Pins to turn on", `aa${UP.repeat(2)} \r`], APPLY], setupFlags("write", "codex"));
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /After registering it, run: faber-board pins on next --client codex/);
    assert.deepEqual(await fs.readdir(configDir), []);
  });
});

it("AC-154: init help lists all setup flags without starting setup", async () => {
  const home = await createDisposableHome();
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [path.resolve("dist/cli.js"), "init", "--help"], {
      cwd: home.rootDir, env: home.env,
    });
    assert.match(stdout, /^Usage: faber-board init/);
    for (const flag of ["provider", "profile", "access", "project", "identity", "url", "view", "project-key",
      "map", "install", "port", "allow-insecure-http", "mcp-client", "pins", "preview", "yes", "json", "help"]) {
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
      ...connectSteps("http://127.0.0.1:1").slice(0, 3), ["API token", "\u0004"],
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
      const listed = (await vikunja.api("GET", "/projects?page=1&per_page=50", undefined, project.token)).json as { id: number }[];
      const position = listed.filter(({ id }) => id > 0).findIndex(({ id }) => id === project.projectId);
      assert.ok(position >= 0);
      const result = await runGuide(home, [
        ...connectSteps(proxy.url, project.token),
        ["Project", `${DOWN.repeat(position)}\r`], ["Kanban view", "\r"], ...profileSteps, ...defaultSteps, APPLY,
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
    tokens: new Set<string | undefined>(),
    echoTokenInProjects: false,
    cardCounts: {} as Record<number, number>,
    onBucketRead: async (_read: number): Promise<void> => {},
  };
  const server = createServer((request, response) => {
    void (async () => {
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(JSON.stringify(body));
      };
      const token = request.headers.authorization?.replace("Bearer ", "");
      state.tokens.add(token);
      if (token !== SAVED_TOKEN && token !== NEW_TOKEN) return send(401, { message: "invalid token" });
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const [, , , , projectId, views, viewId, buckets] = url.pathname.split("/");
      if (url.pathname === "/api/v1/user") return send(200, { id: 1, username: "owner" });
      if (url.pathname === "/api/v1/projects") {
        if (state.echoTokenInProjects) return send(400, { message: `refused ${token}` });
        return send(200, state.pages[Number(url.searchParams.get("page") ?? 1) - 1] ?? [],
          { "x-pagination-total-pages": String(state.pages.length) });
      }
      if (buckets === "buckets") {
        await state.onBucketRead(state.bucketReads += 1);
        return send(200, state.buckets);
      }
      if (buckets === "tasks") return send(200, state.buckets.map((bucket) => ({ ...bucket, count: state.cardCounts[bucket.id] ?? 0, tasks: [] })));
      if (viewId !== undefined) return send(200, state.views.get(Number(projectId))?.find(({ id }) => String(id) === viewId));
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
  ["Where should", `${DOWN}\r`], ["How do you want", "\r"], ["Vikunja address", `${url}\r`], ["API token", `${token}\r`],
];
const SOMETHING_ELSE: Step = ["What do you want to do", `${DOWN}\r`];
const selectSteps: readonly Step[] = [["Project", "\r"], ["Kanban view", "\r"]];
const profileSteps: readonly Step[] = [["Profile name", "\r"], ["Access", "\r"]];
const defaultSteps: readonly Step[] = [["Use this mapping", "\r"], ["Project key", "\r"], ["MCP clients to connect", "\r"]];
const quitSteps: readonly Step[] = [["How do you want", "\u0003"]];

it("AC-160, AC-183, AC-184: reconnect defaults keep write access, key and mapping", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const result = await guideAndCheckTokens(home, [
      SOMETHING_ELSE, ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, APPLY,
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

it("AC-223: the summary names unmapped columns that hold cards", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    fake.state.cardCounts = { 9: 7 };
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    const summary = result.output.slice(result.output.indexOf("Vikunja Connection Plan"));
    assert.match(summary, /Unmapped columns/);
    assert.match(summary, /Icebox: 7 cards/);
  });
});

it("AC-186, AC-187, AC-188: the summary shows a changed key, bucket and removed bucket", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    fake.state.buckets = fake.state.buckets.filter((bucket) => bucket.id !== 9);
    const result = await guideAndCheckTokens(home, [
      SOMETHING_ELSE, ...connectSteps(fake.url), ...selectSteps, ...profileSteps,
      ["Use this mapping", `${DOWN}\r`], ["Stage to change", `${DOWN}${DOWN}\r`], ["Bucket for ready", `${DOWN}${DOWN}\r`],
      ["Use this mapping", "\r"], ["Project key", "NEXT\r"], ["MCP clients to connect", "\r"], APPLY,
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
      SOMETHING_ELSE, ...connectSteps(fake.url), ["Project", `${DOWN}\r`], ["Kanban view", "\r"], ...profileSteps, ...defaultSteps,
      APPLY,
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
      SOMETHING_ELSE, ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps,
      ["Apply this setup?", `${DOWN}\r`, saved.locations.configFile, changed],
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
      SOMETHING_ELSE, ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, APPLY,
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
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps, ...defaultSteps, APPLY,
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
    assert.match(result.output, /Vikunja rejected the credentials.*connect to the existing server again to retry/);
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  });
});

it("AC-179, AC-180: another project and another key can be chosen", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    fake.state.views.set(4, []);
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ["Project", `${DOWN}\r`], ["no Kanban view", ""], ...selectSteps, ...profileSteps,
      ["Use this mapping", "\r"], ["Project key", "BAD KEY\r"], ["Project key", "GOOD\r"],
      ["MCP clients to connect", "\r"], APPLY,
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
      const result = await guideAndCheckTokens(home, [...connectSteps(fake.url), ["No accessible Vikunja projects", `${DOWN}\r`]]);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, /No accessible Vikunja projects\. Ask the operator for access[^]*Quit setup/);
      assert.ok(!result.output.includes("My filter"));
      assert.deepEqual(await fs.readdir(home.rootDir), []);
    });
  }
});

it("AC-189, AC-201: saved filters are neither listed nor selectable and do not block paging", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    fake.state.pages = [[favorites, filter], [filter, ...(fake.state.pages[0] ?? [])]];
    const result = await guideAndCheckTokens(home, [
      ...connectSteps(fake.url), ["Next page", "\r"], ["Previous page", "\u0003"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Work +#3/);
    assert.ok(!result.output.includes("My filter") && !result.output.includes("Favorites"));
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  });
});

it("AC-190: unsupported credential storage is reported before the token prompt", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    home.env["NODE_OPTIONS"] = "--import=data:text/javascript,Object.defineProperty(process,'platform',{value:'win32'})";
    const result = await runGuide(home, [["Where should", `${DOWN}\r`], ["Back", "\r"], ["Where should", "\u0003"]]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Connect an existing server +unavailable: /);
    assert.ok(!result.output.includes("Vikunja address") && !result.output.includes("API token (hidden"));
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

const PRIVATE = "http://192.168.1.20:3456";
const REMOTE = "http://board.example.com";

/** Send requests for the example addresses to the stand-in server. */
function routeTo(home: DisposableHome, url: string): void {
  const code = `const send=globalThis.fetch;globalThis.fetch=(u,o)=>send(String(u).replace(/^http:\\/\\/(192\\.168\\.1\\.20:3456|board\\.example\\.com)/,"${url}"),o)`;
  home.env["NODE_OPTIONS"] = `--import=data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
}

async function runCli(home: DisposableHome, args: readonly string[]) {
  try {
    const done = await promisify(execFile)(process.execPath, [path.resolve("dist/cli.js"), ...args], { cwd: home.rootDir, env: home.env });
    return { status: 0, ...done };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { status: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

it("AC-192, AC-193, AC-194: keys choose the provider and toggle clients", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    const result = await runGuide(home, [
      ["Where should", `${DOWN}${UP}\r`], ["Profile name", "\r"], ["Access", `${DOWN}\r`],
      ["MCP clients to connect", ` ${DOWN}${DOWN} \r`], ["Pins to turn on", "\r"], ["Apply this setup?", "\r"],
    ]);
    assert.equal(result.status, 1, result.output);
    const first = result.output.slice(result.output.indexOf("Where should"), result.output.indexOf("↑↓"));
    assert.equal(first.trim().split("\n").length, 3, "the first screen has a title and two entries");
    assert.match(result.output, /local-sqlite, write access/);
    assert.match(result.output, /MCP client +Claude Code/);
    assert.match(result.output, /MCP client +Antigravity/);
    assert.ok(!/MCP client +Codex/.test(result.output));
    assert.deepEqual(await fs.readdir(home.rootDir), []);
  } finally {
    await home.cleanup();
  }
});

it("AC-152, AC-195, AC-196, AC-197: the Vikunja screen skips unavailable entries and goes back", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    home.env["DOCKER_HOST"] = "tcp://127.0.0.1:1";
    const result = await runGuide(home, [
      ["Where should", `${DOWN}\r`], ["How do you want", `${UP}${UP}`], ["↑↓", ESC], ["Where should", "\u0003"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Connect an existing server[^]*Install locally [^]*Install locally with Docker +unavailable: [^]*Back/);
    assert.ok(!result.output.includes("❯ Install locally with Docker"));
  } finally {
    await home.cleanup();
  }
});

it("AC-198: NO_COLOR keeps the markers and drops color codes", { skip: noPty }, async () => {
  const home = await createDisposableHome();
  try {
    delete home.env["FORCE_COLOR"];
    // Node turns colors off for an unnamed CI, which would hide what this test compares.
    delete home.env["CI"];
    for (const noColor of [false, true]) {
      if (noColor) home.env["NO_COLOR"] = "1";
      else { delete home.env["NO_COLOR"]; home.env["TERM"] = "xterm-256color"; }
      const result = await runGuide(home, [["Where should", "\u0003"]]);
      assert.match(result.output, /❯ Local SQLite/);
      assert.equal(/\u001b\[[0-9;]*m/.test(result.raw), !noColor);
    }
  } finally {
    await home.cleanup();
  }
});

/** Replay cursor movement and erasing to get the text a person sees. */
function screen(raw: string, columns: number, rows: number): string[] {
  const lines = [""];
  let row = 0;
  let column = 0;
  for (const [token] of raw.matchAll(/\u001b\[[?0-9;]*[A-Za-z]|[^]/gu)) {
    const up = /^\u001b\[(\d+)A$/.exec(token);
    if (up !== null) row -= Number(up[1]);
    else if (token === "\u001b[J") { lines[row] = (lines[row] ?? "").slice(0, column); lines.length = row + 1; }
    else if (token === "\r") column = 0;
    else if (token === "\n") { row += 1; lines[row] ??= ""; }
    else if (!token.startsWith("\u001b")) {
      assert.ok(column < columns, "a drawn line fits the terminal");
      const line = (lines[row] ?? "").padEnd(column);
      lines[row] = line.slice(0, column) + token + line.slice(column + 1);
      column += 1;
    }
  }
  return lines.slice(-rows);
}

it("AC-199, AC-214: a long list scrolls and stays readable in a narrow terminal", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const title = "A project with a name that is longer than forty columns";
    fake.state.pages = [[
      ...Array.from({ length: 30 }, (_, index) => ({ id: index + 10, title: `Item ${index + 10}`, identifier: "" })),
      { id: 50, title, identifier: "" },
    ]];
    const size = { rows: 14, columns: 40 };
    const result = await runGuide(home, [
      ...connectSteps(fake.url), ["Project", DOWN.repeat(5)], ["❯ Item 15", `${UP.repeat(7)}`], ["❯ A project", "\u0003"],
    ], [], size);
    assert.equal(result.status, 1, result.output);
    const list = result.raw.slice(result.raw.lastIndexOf("\u001b[?25l")).split("Setup cancelled")[0] ?? "";
    const visible = screen(list, size.columns, size.rows).join("\n");
    assert.match(visible.replace(/\s+/g, " "), new RegExp(`❯ ${title}`));
    assert.equal(visible.match(/A project with/g)?.length, 1);
    assert.match(visible, /↑ more/);
    assert.ok(!visible.includes("Item 10"));
  });
});

it("AC-200: a stage gets the bucket picked from the lists", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const result = await runGuide(home, [
      ...connectSteps(fake.url), ...selectSteps, ...profileSteps,
      ["Use this mapping", `${DOWN}\r`], ["Stage to change", "\r"], ["Bucket for ideas", `${DOWN}\r`],
      ["Changed stage mapping", ""], ...defaultSteps, APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Changed stage mapping\s+ideas +Icebox \(#9\)/);
    const config = await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile);
    assert.equal(config?.profiles["vikunja"]?.stageMapping["ideas"], "9");
  });
});

it("AC-202, AC-210, AC-211, AC-215: a private address without a scheme connects with a note", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    routeTo(home, fake.url);
    const result = await guideAndCheckTokens(home, [
      ...connectSteps("192.168.1.20:3456"), ...selectSteps, ...profileSteps, ...defaultSteps, APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    assert.ok(result.output.includes(`Using ${PRIVATE}`));
    assert.match(result.output, /not encrypted: the token is readable on this network/);
    assert.ok(!result.output.includes("Continue?"));
    assert.match(result.output, /Settings > API Tokens/);
    assert.ok(result.output.includes(`${PRIVATE}/user/settings/api-tokens`));
    assert.match(result.output, /Tick every "read" entry/);
    assert.match(result.output, /Server +http:\/\/192\.168\.1\.20:3456 +not encrypted, private address/);
    const profile = (await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile))?.profiles["vikunja"];
    assert.equal(profile?.baseUrl, PRIVATE);
    assert.equal(profile?.insecureHttpConsent, undefined);
  });
});

it("AC-203 to AC-207, AC-212: remote plain HTTP needs consent for the exact address", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    routeTo(home, fake.url);
    const result = await guideAndCheckTokens(home, [
      ["Where should", `${DOWN}\r`], ["How do you want", "\r"],
      ["Vikunja address", "http://192.168.1.1.example.com\r"], ["Continue?", "\r"],
      ["Vikunja address", `${REMOTE}\r`], ["Continue?", `${DOWN}\r`], ["API token", `${NEW_TOKEN}\r`],
      ...selectSteps, ...profileSteps, ...defaultSteps, APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /❯ No /);
    assert.ok(result.output.indexOf("API token (hidden") > result.output.lastIndexOf("Continue?"));
    const { configFile } = resolveBoardPaths({ env: home.env });
    const config = await loadBoardConfig(configFile);
    const profile = config?.profiles["vikunja"];
    assert.equal(profile?.insecureHttpConsent, REMOTE);

    const doctor = JSON.parse((await runCli(home, ["doctor", "--json"])).stdout) as { checks: { id: string; status: string }[] };
    assert.equal(doctor.checks.find(({ id }) => id === "encryption")?.status, "warn");
    assert.equal(doctor.checks.find(({ id }) => id === "connectivity")?.status, "pass");
    assert.equal((await runCli(home, ["list"])).status, 0);

    await fs.writeFile(configFile, JSON.stringify({ ...config, profiles: { vikunja: { ...profile, baseUrl: `${REMOTE}:8080` } } }));
    const refused = await runCli(home, ["list"]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /needs your consent.*No credentials were sent/);
  });
});

it("AC-112, AC-208, AC-209: scripted setup warns on private HTTP and needs a flag for remote HTTP", async () => {
  await withFake(async (fake, home) => {
    routeTo(home, fake.url);
    home.env["FABER_BOARD_VIKUNJA_TOKEN"] = NEW_TOKEN;
    const connect = (url: string, ...flags: string[]) =>
      runCli(home, ["init", "--provider", "vikunja", "--url", url, "--project", "3", "--json", ...flags]);
    const refused = await connect(REMOTE);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /--allow-insecure-http/);
    assert.deepEqual(await fs.readdir(home.rootDir), []);
    for (const [url, network, ...flags] of [[PRIVATE, "private"], [REMOTE, "remote", "--allow-insecure-http"]] as const) {
      const connected = await connect(url, ...flags);
      assert.equal(connected.status, 0, connected.stderr);
      assert.match(connected.stderr, /Warning: .* is not encrypted/);
      assert.equal((JSON.parse(connected.stdout) as { unencrypted: string }).unencrypted, network);
    }
    assert.equal((await connect(fake.url)).stderr, "");
  });
});

// Saved connection update (AC-228 to AC-242, AC-259 to AC-262).
const CHANGE = "What do you want to change";
const MENU = { review: 0, mapping: 1, address: 2, token: 3, project: 4, access: 6, clients: 8 } as const;
// The highlight returns to Review and apply after every change (AC-261), so each pick counts from there.
const pick = (_from: keyof typeof MENU, to: keyof typeof MENU): Step => [CHANGE, `${DOWN.repeat(MENU[to])}\r`];
const openOnly: Step = ["What do you want to do", "\r"];
/** Move the ready stage from Soon (#10) to To-Do (#8). */
const changeReady: readonly Step[] = [
  pick("review", "mapping"), ["Use this mapping", `${DOWN}\r`], ["Stage to change", `${DOWN}${DOWN}\r`],
  ["Bucket for ready", `${UP}${UP}\r`], ["Use this mapping", "\r"], pick("mapping", "review"),
];

/** Every file under the disposable home with its content. */
async function snapshot(home: DisposableHome) {
  const entries = await fs.readdir(home.rootDir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
  return Promise.all(files.map(async (file) => [file, await fs.readFile(file, "utf8")]));
}

it("AC-228, AC-229: saved connections come first and another setup stays available", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    await saveConnection(fake, home);
    const before = await snapshot(home);
    const result = await runGuide(home, [SOMETHING_ELSE, ["Where should", "\u0003"]]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Update vikunja[^\n]*127\.0\.0\.1[^\n]*WORK \(#3\), active[^]*Set up something else/);
    assert.deepEqual(await snapshot(home), before);
  });
});

it("AC-231, AC-240: only the mapping changes, without an address or token prompt", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const result = await guideAndCheckTokens(home, [openOnly, ...changeReady, APPLY]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Using the saved token/);
    assert.ok(!result.output.includes("Vikunja address") && !result.output.includes("Create a token"));
    assert.match(result.output, /Review changes\s+ready: Soon \(#10\) → To-Do \(#8\)/);
    const profile = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"];
    assert.ok(profile?.credentialRef);
    assert.deepEqual(profile.stageMapping, { ...saved.profile.stageMapping, ready: "8" });
    assert.deepEqual(
      [profile.baseUrl, profile.remoteProjectId, profile.remoteViewId, profile.access, profile.projectKey],
      [fake.url, 3, 7, "write", "WORK"],
    );
    assert.deepEqual(await fs.readdir(saved.locations.credentialsDir), [`${profile.credentialRef}.secret`]);
    assert.equal(await loadCredential(saved.locations.credentialsDir, profile.credentialRef), SAVED_TOKEN);
  });
});

it("AC-232: a stage left unmapped stays unmapped", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const stageMapping = { ...saved.profile.stageMapping };
    delete stageMapping.done;
    await saveBoardConfig(saved.locations.configFile, {
      ...saved.config, profiles: { vikunja: { ...saved.profile, stageMapping } },
    });
    const result = await guideAndCheckTokens(home, [
      openOnly, pick("review", "access"), ["agents can only read", `${UP}\r`], pick("access", "review"), APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    const profile = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"];
    assert.equal(profile?.access, "read");
    assert.deepEqual(profile?.stageMapping, stageMapping);
  });
});

it("AC-230: one of several connections is updated and becomes active", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    await runVikunjaConnectCommand({
      baseUrl: fake.url, readToken: async () => NEW_TOKEN, project: "3", viewId: 7, profileName: "team",
      projectKey: "TEAM", pathOptions: { env: home.env },
    });
    const team = (await loadBoardConfig(saved.locations.configFile))?.profiles["team"];
    const result = await guideAndCheckTokens(home, [["What do you want to do", `${UP}\r`], ...changeReady, APPLY]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Active board: team → vikunja/);
    const config = await loadBoardConfig(saved.locations.configFile);
    assert.equal(config?.activeProfile, "vikunja");
    assert.deepEqual(config?.profiles["team"], team);
  });
});

it("AC-233: a changed address asks for a token and never receives the saved one", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const moved = await startFakeVikunja();
    try {
      const result = await guideAndCheckTokens(home, [
        openOnly, pick("review", "address"), ["Vikunja address", `${moved.url}\r`], ["API token", `${NEW_TOKEN}\r`],
        ...selectSteps, ["Use this mapping", "\r"], pick("address", "review"), APPLY,
      ]);
      assert.equal(result.status, 0, result.output);
      assert.deepEqual([...moved.state.tokens], [NEW_TOKEN]);
      assert.match(result.output, /Project: #3 → Work \(#3\)/);
      assert.equal((await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"]?.baseUrl, moved.url);
    } finally {
      await moved.close();
    }
  });
});

it("AC-234: a rejected saved token is reported and replaced", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    await fs.writeFile(`${saved.locations.credentialsDir}/${saved.credentialRef}.secret`, "revoked-token");
    const result = await guideAndCheckTokens(home, [
      openOnly, ["API token", `${NEW_TOKEN}\r`], [CHANGE, "\r"], APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /rejected the saved token/);
    assert.match(result.output, /API token: replaced/);
  });
});

it("AC-235: the token is replaced by choice", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const result = await guideAndCheckTokens(home, [
      openOnly, pick("review", "token"), ["Create a token under", `${NEW_TOKEN}\r`], pick("token", "review"), APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /API token: replaced/);
    const ref = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"]?.credentialRef;
    assert.ok(ref);
    assert.equal(await loadCredential(saved.locations.credentialsDir, ref), NEW_TOKEN);
  });
});

it("AC-236: another project gets its own view, mapping and key", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const result = await guideAndCheckTokens(home, [
      openOnly, // The menu echoes "Project", so wait for the list entry.
      pick("review", "project"), ["Other", `${DOWN}\r`], ["Kanban view", "\r"],
      ["Use this mapping", "\r"], pick("project", "review"), APPLY,
    ]);
    assert.equal(result.status, 0, result.output);
    const profile = (await loadBoardConfig(saved.locations.configFile))?.profiles["vikunja"];
    assert.deepEqual([profile?.remoteProjectId, profile?.remoteViewId, profile?.projectKey], [4, 17, "VK4"]);
  });
});

it("AC-237: an unreachable server offers another address or exit", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    await saveBoardConfig(saved.locations.configFile, {
      ...saved.config, profiles: { vikunja: { ...saved.profile, baseUrl: "http://127.0.0.1:1" } },
    });
    const before = await snapshot(home);
    const result = await guideAndCheckTokens(home, [openOnly, ["cannot be reached", `${DOWN}\r`]]);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /Enter another address/);
    assert.deepEqual(await snapshot(home), before);
  });
});

it("AC-238, AC-239: nothing is written without a change or after cancelling", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    await saveConnection(fake, home);
    const before = await snapshot(home);
    const unchanged = await guideAndCheckTokens(home, [openOnly, [CHANGE, "\r"], ["Nothing to apply", "\u0003"]]);
    assert.equal(unchanged.status, 1, unchanged.output);
    for (const answer of ["\r", "\u0003"]) {
      const result = await guideAndCheckTokens(home, [
        openOnly, pick("review", "clients"), ["MCP clients to connect", " \r"], pick("clients", "mapping"),
        ...changeReady.slice(1), ["Pins to turn on", "\r"], ["Apply this setup?", answer],
      ]);
      assert.match(result.output, /MCP client +Claude Code/);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, /Setup cancelled/);
    }
    assert.deepEqual(await snapshot(home), before);
  });
});

it("AC-240, AC-241: a replaced token file is removed only when no profile uses it", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    await saveBoardConfig(saved.locations.configFile, {
      ...saved.config, profiles: { vikunja: saved.profile, copy: { ...saved.profile, name: "copy" } },
    });
    const reconnect = (profileName: string) => runVikunjaConnectCommand({
      baseUrl: fake.url, readToken: async () => NEW_TOKEN, project: "3", viewId: 7, profileName,
      projectKey: "WORK", pathOptions: { env: home.env },
    });
    await reconnect("vikunja");
    const tokensUsed = async (profileName: string) => {
      fake.state.tokens.clear();
      await runListCommand({ profileName, pathOptions: { env: home.env } });
      return [...fake.state.tokens];
    };
    assert.deepEqual(await tokensUsed("copy"), [SAVED_TOKEN]);
    assert.deepEqual(await tokensUsed("vikunja"), [NEW_TOKEN]);
    assert.equal(await loadCredential(saved.locations.credentialsDir, saved.credentialRef), SAVED_TOKEN);
    await reconnect("copy");
    await assert.rejects(fs.access(`${saved.locations.credentialsDir}/${saved.credentialRef}.secret`), /ENOENT/);
    assert.equal((await fs.readdir(saved.locations.credentialsDir)).length, 2);
  });
});

it("AC-242: a profile changed during the review is not overwritten", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const changed = JSON.stringify({
      ...saved.config, profiles: { vikunja: { ...saved.profile, projectKey: "OTHER" } },
    });
    const result = await guideAndCheckTokens(home, [
      openOnly, ...changeReady, ["Apply this setup?", `${DOWN}\r`, saved.locations.configFile, changed],
    ]);
    assert.notEqual(result.status, 0, result.output);
    assert.match(result.output, /setup plan changed/);
    assert.equal(await fs.readFile(saved.locations.configFile, "utf8"), changed);
  });
});

it("AC-233: an error from the new address never shows the new token", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    await saveConnection(fake, home);
    const moved = await startFakeVikunja();
    moved.state.echoTokenInProjects = true;
    try {
      const result = await guideAndCheckTokens(home, [
        openOnly, pick("review", "address"), ["Vikunja address", `${moved.url}\r`], ["API token", `${NEW_TOKEN}\r`],
        ["REDACTED", ""], [CHANGE, "\u0003"],
      ]);
      assert.match(result.output, /refused \[REDACTED\]/);
    } finally {
      await moved.close();
    }
  });
});

it("AC-242: a board switched during the review stops a change and a client registration", { skip: noPty }, async () => {
  for (const clientsOnly of [false, true]) {
    await withFake(async (fake, home) => {
      const saved = await saveConnection(fake, home);
      const changed = JSON.stringify({
        ...saved.config, activeProfile: "copy", profiles: { vikunja: saved.profile, copy: { ...saved.profile, name: "copy" } },
      });
      const edit: readonly Step[] = clientsOnly
        ? [pick("review", "clients"), ["MCP clients to connect", " \r"], pick("clients", "review")]
        : changeReady;
      const result = await guideAndCheckTokens(home, [
        openOnly, ...edit, ...(clientsOnly ? [["Pins to turn on", "\r"] as const] : []), ["Apply this setup?", `${DOWN}\r`, saved.locations.configFile, changed],
      ]);
      assert.notEqual(result.status, 0, result.output);
      assert.match(result.output, /setup plan changed/);
      assert.equal(await fs.readFile(saved.locations.configFile, "utf8"), changed);
      await assert.rejects(fs.access(path.join(home.rootDir, ".claude.json")));
    });
  }
});

it("AC-204: declining a saved remote HTTP address asks for another one", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const baseUrl = "http://board.example.invalid";
    await saveBoardConfig(saved.locations.configFile, {
      ...saved.config, profiles: { vikunja: { ...saved.profile, baseUrl, insecureHttpConsent: baseUrl } },
    });
    fake.state.tokens.clear();
    const result = await guideAndCheckTokens(home, [
      openOnly, ["remote address without encryption", "\r"], ["Vikunja address", `${fake.url}\r`], ["API token", "\u0003"],
    ]);
    assert.equal(result.status, 1, result.output);
    assert.ok(!result.output.includes("Using the saved token"));
    assert.equal(fake.state.tokens.size, 0);
  });
});

it("AC-259 to AC-262: leaving the update screen never loses changes silently", { skip: noPty }, async () => {
  await withFake(async (fake, home) => {
    const saved = await saveConnection(fake, home);
    const before = await snapshot(home);
    const makeRead: readonly Step[] = [openOnly, pick("review", "access"), ["agents can only read cards", `${UP}\r`]];
    // AC-260: Back without changes leaves at once.
    const plain = await guideAndCheckTokens(home, [openOnly, [CHANGE, ESC], ["What do you want to do", "\u0003"]]);
    assert.doesNotMatch(plain.output, /Changes not applied yet/);
    // AC-259: Back lists the changes and offers three choices.
    const keep = await guideAndCheckTokens(home, [
      ...makeRead, [CHANGE, ESC], ["Leave without applying?", `${DOWN}\r`], [CHANGE, "\u0003"],
    ]);
    assert.match(keep.output, /Changes not applied yet\s+Access: write → read/);
    assert.match(keep.output, /Leave without applying\?.*Review and apply.*Keep editing.*Discard changes/s);
    assert.match(keep.output, /Setup cancelled\. Your changes were not saved\./);
    // AC-261: after a change the highlight is on Review and apply, so Enter opens the review.
    const highlighted = await guideAndCheckTokens(home, [...makeRead, [CHANGE, "\r"], ["Apply this setup?", "\u0003"]]);
    assert.match(highlighted.output, /Review changes\s+Access: write → read/);
    assert.match(highlighted.output, /Your changes were not saved/);
    // Back, then Review and apply (the first choice) goes to the review screen.
    const review = await guideAndCheckTokens(home, [
      ...makeRead, [CHANGE, ESC], ["Leave without applying?", "\r"], ["Apply this setup?", "\r"],
    ]);
    assert.match(review.output, /Review changes\s+Access: write → read/);
    // Discard leaves without writing.
    const discard = await guideAndCheckTokens(home, [
      ...makeRead, [CHANGE, ESC], ["Leave without applying?", `${DOWN}${DOWN}\r`], ["What do you want to do", "\u0003"],
    ]);
    assert.equal(discard.status, 1, discard.output);
    assert.doesNotMatch(discard.output, /not saved/);
    // AC-262: Ctrl-C with changes says they were not saved.
    const interrupted = await guideAndCheckTokens(home, [...makeRead, [CHANGE, "\u0003"]]);
    assert.equal(interrupted.status, 1, interrupted.output);
    assert.match(interrupted.output, /Your changes were not saved/);
    // A selected MCP client alone is a change too.
    const client = await guideAndCheckTokens(home, [
      openOnly, pick("review", "clients"), ["MCP clients to connect", " \r"], [CHANGE, ESC], ["Leave without applying?", "\u0003"],
    ]);
    assert.match(client.output, /Changes not applied yet\s+MCP clients: Claude Code/);
    assert.match(client.output, /Your changes were not saved/);
    // Ctrl-C on a screen opened from the menu: a picked bucket or project is not in the draft yet.
    const nested: readonly (readonly Step[])[] = [
      changeReady.slice(0, 4),
      [pick("review", "project"), ["Other", `${DOWN}\r`], ["Kanban view", "\r"]],
    ];
    for (const steps of nested) {
      const result = await guideAndCheckTokens(home, [openOnly, ...steps, ["Use this mapping", "\u0003"]]);
      assert.equal(result.status, 1, result.output);
      assert.match(result.output, /Your changes were not saved/);
    }
    // Opening the mapping without changing it loses nothing.
    const opened = await guideAndCheckTokens(home, [openOnly, pick("review", "mapping"), ["Use this mapping", "\u0003"]]);
    assert.match(opened.output, /Nothing was changed/);
    assert.deepEqual(await snapshot(home), before);
    assert.equal(saved.profile.access, "write");
  });
});
