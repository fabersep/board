// Handoff benchmark: card key alone, hand-written note, or neither. See README.md.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { otherCards, tasks } from "./tasks.mjs";

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, "../../dist/cli.js");
const { values: opt } = parseArgs({ options: {
  trials: { type: "string", default: "1" }, tasks: { type: "string" }, arms: { type: "string", default: "card,note,none" },
  model: { type: "string", default: "claude-haiku-5-5" }, effort: { type: "string", default: "low" },
  parallel: { type: "string", default: "5" }, out: { type: "string" }, check: { type: "boolean", default: false },
} });
const chosen = tasks.filter((t) => !opt.tasks || opt.tasks.split(",").includes(t.id));

async function workingCopy(root, task) {
  const dir = join(root, "repo");
  for (const [file, text] of Object.entries(task.files)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  const git = (...args) => exec("git", ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", ...args], { cwd: dir });
  await git("init", "-q"); await git("add", "."); await git("commit", "-qm", "Start the work");
  return dir;
}

const grade = async (task, dir) => {
  try { return JSON.parse((await exec(process.execPath, [join(here, "grade.mjs"), task.id, dir], { timeout: 20_000 })).stdout); }
  catch { return Object.fromEntries(Object.keys(task.checks).map((name) => [name, false])); }
};

/** 15 cards on one board: the three tasks with a checkpoint, among other cards. */
async function board(home) {
  const env = { ...process.env, FABER_BOARD_HOME: home, FABER_BOARD_AGENT: "Earlier session" };
  const run = async (...args) => (await exec(process.execPath, [cli, ...args], { env })).stdout;
  await run("init", "--provider", "sqlite", "--project", "DEMO", "--access", "write");
  const keys = {};
  const add = async (title, description) => /DEMO-\d+/.exec(await run("add", title, "--description", description))[0];
  for (const [i, title] of otherCards.entries()) {
    await add(title, `${title}. Agree on the wording first, then change it and check it on the test site.`);
    const task = i % 4 === 3 ? tasks[(i - 3) / 4] : undefined;
    if (!task) continue;
    const c = task.card;
    const key = keys[task.id] = await add(c.title, c.description);
    await run("comment", key, "--checkpoint", "--done", c.done, "--check", "passed:npm test", "--remaining", c.remaining, "--next", c.next, "--code", "local_edits", ...c.decisions.flatMap((d) => ["--decision", d]));
  }
  return { keys, run };
}

async function session(arm, task, trial) {
  const root = await mkdtemp(join(tmpdir(), "handoff-"));
  try {
    const dir = await workingCopy(root, task);
    const args = ["-p", "--model", opt.model, "--effort", opt.effort, "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "json", "--permission-mode", "acceptEdits", "--max-budget-usd", "0.5"];
    const allowed = ["Read", "Edit", "Write", "Glob", "Grep", "Bash(npm test:*)", "Bash(node:*)", "Bash(git:*)", "Bash(ls:*)", "Bash(cat:*)"];
    const next = "When you stop, end with a short handoff note for the next session.";
    let prompt = arm === "note" ? `${task.note} ${next}` : `${task.vague} ${next}`;
    let cards;
    if (arm === "card") {
      const home = join(root, "board");
      cards = await board(home);
      const mcp = join(root, "mcp.json");
      await writeFile(mcp, JSON.stringify({ mcpServers: { "faber-board": { type: "stdio", command: process.execPath, args: [cli, "mcp", "--access", "write"], env: { FABER_BOARD_HOME: home } } } }));
      args.push("--mcp-config", mcp);
      allowed.push("mcp__faber-board");
      prompt = `Do ${cards.keys[task.id]}. Leave a checkpoint on the card when you stop.`;
    }
    args.push("--allowedTools", allowed.join(","));
    const child = exec("claude", args, { cwd: dir, timeout: 240_000, maxBuffer: 1 << 26 });
    child.child.stdin.end(prompt);
    const r = JSON.parse((await child).stdout);
    const checks = await grade(task, dir);
    const row = { arm, task: task.id, trial, promptWords: prompt.replace(next, "").replace(/Leave a checkpoint.*/, "").trim().split(/\s+/).length, met: Object.values(checks).filter(Boolean).length, of: Object.keys(checks).length, checks,
      tokens: { input: r.usage.input_tokens, cacheWrite: r.usage.cache_creation_input_tokens, cacheRead: r.usage.cache_read_input_tokens, output: r.usage.output_tokens },
      turns: r.num_turns, seconds: Math.round(r.duration_ms / 1000), costUsd: r.total_cost_usd, isError: r.is_error, denials: (r.permission_denials ?? []).map((d) => d.tool_name) };
    if (cards) {
      const shown = JSON.parse(await cards.run("show", cards.keys[task.id], "--json"));
      row.checkpointSaved = (shown.card.handoff?.history?.length ?? 0) > 1;
    }
    return row;
  } catch (error) {
    return { arm, task: task.id, trial, failed: String(error.message).slice(0, 200) };
  } finally { await rm(root, { recursive: true, force: true }); }
}

if (opt.check) {
  for (const task of chosen) {
    const root = await mkdtemp(join(tmpdir(), "handoff-"));
    const dir = await workingCopy(root, task);
    const before = await grade(task, dir);
    for (const [file, change] of Object.entries(task.solution)) await writeFile(join(dir, file), change(await readFile(join(dir, file), "utf8")));
    const after = await grade(task, dir);
    console.log(task.id, "unfinished:", Object.values(before).filter(Boolean).length, "solved:", Object.values(after).filter(Boolean).length, "of", Object.keys(after).length);
    await rm(root, { recursive: true, force: true });
  }
  process.exit(0);
}

const queue = [];
for (let trial = 1; trial <= Number(opt.trials); trial++) for (const task of chosen) for (const arm of opt.arms.split(",")) queue.push([arm, task, trial]);
const rows = [];
await Promise.all(Array.from({ length: Number(opt.parallel) }, async () => {
  for (let job; (job = queue.shift());) {
    const row = await session(...job);
    rows.push(row);
    console.log(JSON.stringify({ ...row, checks: undefined }));
  }
}));

const total = (r) => r.tokens.input + r.tokens.cacheWrite + r.tokens.cacheRead + r.tokens.output;
const median = (list) => { const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const summary = opt.arms.split(",").map((arm) => {
  const ok = rows.filter((r) => r.arm === arm && !r.failed);
  if (!ok.length) return { arm, runs: 0 };
  return { arm, runs: ok.length, failedRuns: rows.filter((r) => r.arm === arm && r.failed).length, met: ok.reduce((n, r) => n + r.met, 0), of: ok.reduce((n, r) => n + r.of, 0), complete: ok.filter((r) => r.met === r.of).length,
    medianTokens: median(ok.map(total)), medianNewTokens: median(ok.map((r) => total(r) - r.tokens.cacheRead)), medianOutput: median(ok.map((r) => r.tokens.output)), medianTurns: median(ok.map((r) => r.turns)), medianSeconds: median(ok.map((r) => r.seconds)), medianCostUsd: Number(median(ok.map((r) => Math.round(r.costUsd * 1e6))) / 1e6), medianPromptWords: median(ok.map((r) => r.promptWords)),
    ...(arm === "card" ? { checkpointsSaved: ok.filter((r) => r.checkpointSaved).length } : {}) };
});
console.table(summary);
if (opt.out) {
  const cliVersion = (await exec("claude", ["--version"])).stdout.trim();
  await mkdir(dirname(opt.out), { recursive: true });
  await writeFile(opt.out, JSON.stringify({ date: new Date().toISOString().slice(0, 10), model: opt.model, effort: opt.effort, client: cliVersion, node: process.version, board: JSON.parse(await readFile(resolve(here, "../../package.json"), "utf8")).version, summary, rows: rows.sort((a, b) => a.trial - b.trial || a.task.localeCompare(b.task) || a.arm.localeCompare(b.arm)) }, null, 1) + "\n");
}
