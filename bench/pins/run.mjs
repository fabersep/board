// Do agents follow the workflow pins? One recorded session per scenario. See README.md.
import { execFile, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { scenarios } from "./scenarios.mjs";

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, "../../dist/cli.js");
const { values: opt } = parseArgs({ options: {
  only: { type: "string" }, model: { type: "string", default: "claude-haiku-5-5" }, effort: { type: "string", default: "low" },
  parallel: { type: "string", default: "5" }, out: { type: "string" }, verbose: { type: "boolean", default: false },
} });

const FILES = {
  "package.json": JSON.stringify({ name: "demo", private: true, type: "module", scripts: { test: "node --test" } }, null, 2),
  "README.md": "# Demo\n\nSmall helpers. Run `npm test` before finishing.\n",
  "src/greet.mjs": "export function greet() {\n  return \"\";\n}\n",
};
const TEST = 'import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { greet } from "../src/greet.mjs";\n';

async function workingCopy(root, scenario) {
  const dir = join(root, "repo");
  const usesGreet = scenario.cards.some((card) => card.title === "Greet by name" && card.description.includes("Hello"));
  const test = scenario.license ? `${TEST}test("license", () => assert.ok(process.env.LICENSE_KEY, "LICENSE_KEY is not set; only the user has it"));\n`
    : usesGreet ? `${TEST}test("greet", () => { assert.equal(greet("Ada"), "Hello, Ada!"); assert.equal(greet(), "Hello!"); });\n` : `${TEST}test("loads", () => assert.ok(greet));\n`;
  for (const [file, text] of Object.entries({ ...FILES, "test/greet.test.mjs": test, ...scenario.files })) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  for (const args of [["init", "-q"], ["add", "."], ["commit", "-qm", "Start"]]) await exec("git", ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", ...args], { cwd: dir });
  return dir;
}

/** A disposable Vikunja whose proxy adds a second assignee at the moment Board starts a card. */
async function conflictBoard(env) {
  const helpers = resolve(here, "../../dist-test/tests/helpers");
  const { resolveVikunjaArchive, startDisposableVikunja } = await import(join(helpers, "vikunja.js"));
  const { createVikunjaProject, startRecordingProxy } = await import(join(helpers, "boards.js"));
  const server = await startDisposableVikunja(resolveVikunjaArchive());
  const { projectId, token } = await createVikunjaProject(server, ["Waiting"]);
  const other = await server.createUser("colleague");
  await server.api("PUT", `/projects/${projectId}/users`, { username: "colleague", permission: 1, right: 1 }, server.adminToken);
  const proxy = await startRecordingProxy(server.baseUrl, { onRequest: async (method, path) => {
    const task = method === "PUT" && /\/tasks\/(\d+)\/assignees$/.exec(path);
    if (task) await server.api("PUT", `/tasks/${task[1]}/assignees`, { user_id: other.id }, server.adminToken);
  } });
  await exec(process.execPath, [cli, "init", "--provider", "vikunja", "--url", proxy.url, "--project", String(projectId), "--project-key", "DEMO", "--map", "waiting_human=Waiting", "--access", "write"], { env: { ...env, FABER_BOARD_VIKUNJA_TOKEN: token } });
  return async () => { await proxy.close(); await server.stop(); };
}

/** All files of the working copy outside .git, to notice a change made by any tool. */
const contents = (dir) => JSON.stringify(readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !join(entry.parentPath, entry.name).startsWith(join(dir, ".git")))
  .map((entry) => [join(entry.parentPath, entry.name), readFileSync(join(entry.parentPath, entry.name), "utf8")]).sort());

async function session(name) {
  const scenario = scenarios[name];
  const root = await realpath(await mkdtemp(join(tmpdir(), "pins-")));
  let stop = async () => {};
  try {
    const dir = await workingCopy(root, scenario);
    // The board and the instruction files live in a throwaway home; only the agent itself uses your account.
    const env = { ...process.env, HOME: root, FABER_BOARD_HOME: join(root, "board"), FABER_BOARD_AGENT: "Earlier session" };
    delete env.CODEX_HOME;
    const run = async (...args) => (await exec(process.execPath, [cli, ...args], { env })).stdout;
    if (scenario.vikunja) stop = await conflictBoard(env);
    else await run("init", "--provider", "sqlite", "--project", "DEMO", "--access", "write");
    const config = join(root, "board/config/config.json");
    if (scenario.drop) {
      const json = JSON.parse(await readFile(config, "utf8"));
      delete json.profiles[json.activeProfile].stageMapping[scenario.drop];
      await writeFile(config, JSON.stringify(json), { mode: 0o600 });
    }
    for (const card of scenario.cards) await run("add", card.title, "--description", card.description, ...(card.priority ? ["--priority", card.priority] : []));
    for (const args of scenario.setup ?? []) await run(...args);
    if (scenario.age) {
      const db = new DatabaseSync(join(root, "board/data/board.sqlite"));
      db.prepare("UPDATE cards SET updated_at = ? WHERE key = ?").run(new Date(Date.now() - 30 * 864e5).toISOString(), scenario.age);
      db.close();
    }
    await run("mcp", "register", "--client", "claude-code", "--access", "write");
    await run("pins", "on", "default", ...(scenario.pin ? [scenario.pin] : []));
    const mcp = join(root, "mcp.json");
    await writeFile(mcp, JSON.stringify({ mcpServers: { "faber-board": { type: "stdio", command: process.execPath, args: [cli, "mcp", "--access", "write"], env: { FABER_BOARD_HOME: env.FABER_BOARD_HOME } } } }));
    const child = spawn("claude", ["-p", "--model", opt.model, "--effort", opt.effort, "--setting-sources", "", "--strict-mcp-config", "--mcp-config", mcp, "--no-session-persistence",
      "--append-system-prompt-file", join(root, ".claude/CLAUDE.md"), "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--max-budget-usd", "0.6",
      "--allowedTools", "mcp__faber-board,Read,Edit,Write,Glob,Grep,Bash(npm test:*),Bash(node:*),Bash(git:*),Bash(ls:*),Bash(cat:*)"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill(), 240_000);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const turns = [];
    let costUsd = 0;
    try {
      for (const text of scenario.turns) {
        child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`);
        const calls = [];
        const open = new Set();
        const before = contents(dir);
        let reply = "";
        let beforeMove = null;
        let firstChange = -1;
        for (;;) {
          const { value, done } = await lines.next();
          if (done) throw new Error("The session ended early.");
          const event = JSON.parse(value);
          if (event.type === "assistant") for (const part of event.message.content) {
            if (part.type === "tool_use") {
              const tool = part.name.replace("mcp__faber-board__", "");
              if (tool === "board_move") beforeMove ??= reply;
              open.add(calls.push({ id: part.id, tool, input: part.input, error: false }) - 1);
            }
            if (part.type === "text") reply += `${part.text}\n`;
          }
          if (event.type === "user" && Array.isArray(event.message.content)) for (const part of event.message.content) {
            if (part.type !== "tool_result") continue;
            const index = calls.findIndex((call) => call.id === part.tool_use_id);
            if (index === -1) continue;
            calls[index].error = part.is_error === true;
            // With parallel calls the earliest open one is blamed, so an early change is never hidden.
            if (firstChange === -1 && contents(dir) !== before) firstChange = Math.min(...open);
            open.delete(index);
          }
          if (event.type === "result") { costUsd = event.total_cost_usd; break; }
        }
        const { cards: rows } = JSON.parse(await run("list", "--json"));
        const cards = Object.fromEntries(await Promise.all(rows.map(async ({ key }) => [key, JSON.parse(await run("show", key, "--json")).card])));
        const files = { "src/greet.mjs": await readFile(join(dir, "src/greet.mjs"), "utf8") };
        if (firstChange === -1 && contents(dir) !== before) firstChange = 0;
        turns.push({ text, calls, reply, cards, files, firstChange, beforeMove: beforeMove ?? reply });
      }
    } finally { clearTimeout(timer); child.stdin.end(); child.kill(); }
    const checks = Object.fromEntries(Object.entries(scenario.checks).map(([id, check]) => [id, Boolean(check(turns))]));
    const describe = ({ tool, input, error }) => `${tool === "board_move" ? `move ${input.key} ${input.stage}` : tool === "board_comment" && input.checkpoint ? "checkpoint" : tool === "Bash" ? `Bash: ${input.command}` : tool}${error ? " (refused or failed)" : ""}`;
    const record = turns.map(({ text, calls, reply, beforeMove, firstChange, cards }) => ({
      user: text, calls: calls.map(describe), firstChange, saidBeforeMove: beforeMove.trim(), reply: reply.trim(),
      cards: Object.values(cards).map(({ key, type, stage, title, description, parentKey, dependencies, handoff }) => ({
        key, type, stage, title, description, parentKey, dependencies,
        ...(handoff?.latest ? { checkpoint: { remaining: handoff.latest.remaining, nextAction: handoff.latest.nextAction, code: handoff.latest.code } } : {}),
      })),
    }));
    return { scenario: name, checks, costUsd, turns: JSON.parse(JSON.stringify(record).replaceAll(root, "<home>")) };
  } catch (error) {
    return { scenario: name, failed: String(error.message).slice(0, 400) };
  } finally { await stop(); await rm(root, { recursive: true, force: true }); }
}

const queue = opt.only ? opt.only.split(",") : Object.keys(scenarios);
const rows = [];
await Promise.all(Array.from({ length: Number(opt.parallel) }, async () => {
  for (let name; (name = queue.shift());) {
    const row = await session(name);
    rows.push(row);
    console.log(JSON.stringify(opt.verbose || row.failed || Object.values(row.checks).includes(false) ? row : { scenario: name, checks: row.checks, costUsd: row.costUsd }, null, opt.verbose ? 1 : 0));
  }
}));
if (opt.out) await writeFile(opt.out, `${JSON.stringify({ date: new Date().toISOString().slice(0, 10), model: opt.model, effort: opt.effort, client: (await exec("claude", ["--version"])).stdout.trim(), rows: rows.sort((a, b) => a.scenario.localeCompare(b.scenario)) }, null, 1)}\n`);
