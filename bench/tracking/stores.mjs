// Three places for the same tasks. Each can create the project, say where tasks live, and read them back.
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { taskList } from "./data.mjs";

const exec = promisify(execFile);
const cli = resolve(dirname(fileURLToPath(import.meta.url)), "../../dist/cli.js");
const boardRun = (home) => async (...args) => (await exec(process.execPath, [cli, ...args], { env: { ...process.env, FABER_BOARD_HOME: home, FABER_BOARD_AGENT: "Earlier session" }, maxBuffer: 1 << 26 })).stdout;

let seed;
/** Build the board once with the public CLI, then copy it for each run. */
async function boardSeed(root) {
  const home = join(root, "seed");
  const run = boardRun(home);
  await run("init", "--provider", "sqlite", "--project", "DEMO", "--access", "write");
  for (const t of taskList) await run("add", t.title, "--description", t.description, "--priority", String(t.priority), "--stage", t.stage === "in_progress" ? "ready" : t.stage);
  for (const t of taskList) {
    for (const need of t.needs) await run("needs", t.key, need);
    for (const text of t.log) await run("comment", t.key, text);
    if (t.stage === "in_progress") await run("move", t.key, "in_progress");
  }
  // The default pins, exactly as setup writes them. HOME is a throwaway folder, so no real instruction file is touched.
  const env = { ...process.env, HOME: root, FABER_BOARD_HOME: home };
  delete env.CODEX_HOME;
  await exec(process.execPath, [cli, "mcp", "register", "--client", "claude-code", "--access", "write"], { env });
  await exec(process.execPath, [cli, "pins", "on", "default"], { env });
  return { home, pins: await readFile(join(root, ".claude/CLAUDE.md"), "utf8") };
}

export const stores = {
  board: {
    where: "They are on the board that the faber-board tools read and change.",
    async create(root, dir, shared) {
      const { home: from, pins } = await (seed ??= boardSeed(shared));
      const home = join(root, "board");
      await cp(from, home, { recursive: true });
      const file = join(home, "config", "config.json");
      await writeFile(file, (await readFile(file, "utf8")).replaceAll(from, home));
      const mcp = join(root, "mcp.json");
      await writeFile(mcp, JSON.stringify({ mcpServers: { "faber-board": { type: "stdio", command: process.execPath, args: [cli, "mcp", "--access", "write"], env: { FABER_BOARD_HOME: home } } } }));
      return { args: ["--mcp-config", mcp], allowed: ["mcp__faber-board"], instructions: pins };
    },
    async read(root) {
      const run = boardRun(join(root, "board"));
      const { cards } = JSON.parse(await run("list", "--json", "--limit", "200"));
      const out = {};
      const queue = [...cards];
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let row; (row = queue.pop());) {
          const { card } = JSON.parse(await run("show", row.key, "--json"));
          out[card.key] = { title: card.title, stage: card.stage, priority: card.priority, needs: card.dependencies, description: card.description, record: JSON.stringify([card.comments.map((c) => c.body), card.handoff.history]) };
        }
      }));
      return out;
    },
    async change(root, key, { stage, record }) {
      const run = boardRun(join(root, "board"));
      if (record) await run("comment", key, record);
      if (stage) await run("move", key, stage);
    },
  },
  folder: {
    where: "Each task is one file, tasks/DEMO-<n>.md, with its fields on top, the description, and a log where new records are added at the end.",
    async create(_root, dir) {
      await mkdir(join(dir, "tasks"), { recursive: true });
      for (const t of taskList) await writeFile(join(dir, "tasks", `${t.key}.md`), `---\ntitle: "${t.title}"\nstage: ${t.stage}\npriority: ${t.priority}\nneeds: [${t.needs.join(", ")}]\n---\n\n${t.description}\n\n## Log\n${t.log.map((l) => `\n- 2026-12-01, earlier session: ${l}`).join("")}\n`);
      return { args: [], allowed: [] };
    },
    async read(_root, dir) {
      const out = {};
      for (const file of await readdir(join(dir, "tasks"))) {
        const m = /^---\n([\s\S]*?)\n---\n([\s\S]*?)\n## Log([\s\S]*)$/.exec(await readFile(join(dir, "tasks", file), "utf8"));
        if (!m) continue;
        const field = (name) => new RegExp(`^${name}:\\s*(.*)$`, "m").exec(m[1])?.[1].trim().replace(/^"|"$/g, "");
        out[file.replace(".md", "")] = { title: field("title"), stage: field("stage"), priority: Number(field("priority")), needs: field("needs")?.match(/DEMO-\d+/g) ?? [], description: m[2].trim(), record: m[3] };
      }
      return out;
    },
    async change(_root, key, { stage, record }, dir) {
      const file = join(dir, "tasks", `${key}.md`);
      let text = await readFile(file, "utf8");
      if (stage) text = text.replace(/^stage: .*$/m, `stage: ${stage}`);
      await writeFile(file, record ? `${text}- ${record}\n` : text);
    },
  },
  json: {
    where: "They are in tasks.json: a list of tasks, each with its fields, a description and a log where new records are added at the end.",
    async create(_root, dir) {
      await writeFile(join(dir, "tasks.json"), JSON.stringify(taskList.map((t) => ({ ...t, log: t.log.map((text) => ({ at: "2026-12-01", by: "earlier session", text })) })), null, 2) + "\n");
      return { args: [], allowed: [] };
    },
    async read(_root, dir) {
      const list = JSON.parse(await readFile(join(dir, "tasks.json"), "utf8"));
      return Object.fromEntries(list.map((t) => [t.key, { title: t.title, stage: t.stage, priority: t.priority, needs: t.needs ?? [], description: t.description, record: JSON.stringify(t.log ?? []) }]));
    },
    async change(_root, key, { stage, record }, dir) {
      const file = join(dir, "tasks.json");
      const list = JSON.parse(await readFile(file, "utf8"));
      const t = list.find((x) => x.key === key);
      if (stage) t.stage = stage;
      if (record) t.log.push({ at: "2026-12-22", by: "script", text: record });
      await writeFile(file, JSON.stringify(list, null, 2) + "\n");
    },
  },
};
