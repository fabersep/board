// Does the record of 100 tasks stay correct over many sessions? See README.md.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs, promisify } from "node:util";
import { code, inReview, placeAndStages, results, rules, solvedCode, startable, steps, taskList } from "./data.mjs";
import { stores } from "./stores.mjs";

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({ options: {
  trials: { type: "string", default: "1" }, arms: { type: "string", default: "board,folder,json" }, process: { type: "string", default: "rules,none" },
  model: { type: "string", default: "claude-haiku-5-5" }, effort: { type: "string", default: "low" },
  parallel: { type: "string", default: "3" }, out: { type: "string" }, log: { type: "string" }, only: { type: "string" }, check: { type: "boolean", default: false },
} });
const arms = opt.arms.split(",");
const modes = opt.process.split(",");
// --only runs some of the sessions, to try a fix. Checks of the other sessions then fail and do not count.
const chosen = steps.map((step) => step.filter(([name]) => !opt.only || opt.only.split(",").includes(name))).filter((step) => step.length > 0);
const shared = await mkdtemp(join(tmpdir(), "tracking-seed-"));

async function project(arm) {
  const root = await mkdtemp(join(tmpdir(), "tracking-"));
  const dir = join(root, "repo");
  for (const [file, text] of Object.entries(code)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), text);
  }
  const setup = await stores[arm].create(root, dir, shared);
  const git = (...args) => exec("git", ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", ...args], { cwd: dir });
  await git("init", "-q"); await git("add", "."); await git("commit", "-qm", "Start");
  return { root, dir, setup };
}

async function session(arm, p, name, prompt, mode, trial) {
  const allowed = ["Read", "Edit", "Write", "Glob", "Grep", ...["npm test", "node", "git", "ls", "cat", "grep", "rg", "jq", "sed", "head", "tail", "find", "wc", "date", "python3", "echo"].map((c) => `Bash(${c}:*)`), ...p.setup.allowed];
  const args = ["-p", "--model", opt.model, "--effort", opt.effort, "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence", "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits", "--max-budget-usd", "0.5",
    "--append-system-prompt", [(mode === "rules" ? rules : placeAndStages)(stores[arm].where), p.setup.instructions].filter(Boolean).join("\n\n"), ...p.setup.args, "--allowedTools", allowed.join(",")];
  try {
    const child = exec("claude", args, { cwd: p.dir, timeout: 240_000, maxBuffer: 1 << 26 });
    child.child.stdin.end(prompt);
    const { stdout } = await child;
    if (opt.log) {
      await mkdir(opt.log, { recursive: true });
      await writeFile(join(opt.log, `${mode}-${arm}-${trial}-${name.replace(" ", "-")}.jsonl`), stdout);
    }
    const r = stdout.trim().split("\n").map((line) => JSON.parse(line)).findLast((event) => event.type === "result");
    const u = r.usage;
    return { name, answer: r.result ?? "", tokens: u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens + u.output_tokens, turns: r.num_turns, seconds: Math.round(r.duration_ms / 1000), costUsd: r.total_cost_usd, denied: (r.permission_denials ?? []).length };
  } catch (error) { return { name, answer: "", failed: String(error.message).slice(-200) }; }
}

const codeChecks = `import { pathToFileURL } from "node:url";
const { toCsv } = await import(pathToFileURL(process.argv[1]).href);
const one = (customer) => toCsv([{ id: 1, customer, totalCents: 1250, status: "paid" }]);
const first = /1;Ada;12,50/.test(one("Ada")) && !/Zed/.test(toCsv([{ id: 7, customer: "Zed", totalCents: 1, status: "cancelled" }]));
const second = one("=SUM(A1)").includes("'=SUM(A1)") && one('A "B"').includes('""B""');
console.log(JSON.stringify([first, second])); process.exit(0);`;

const keysIn = (answer) => [...new Set((/ANSWER:(.*)$/m.exec(answer.replaceAll("*", ""))?.[1] ?? "").match(/DEMO-\d+/g) ?? [])].sort();
const same = (a, b) => isDeepStrictEqual([...a].sort(), [...b].sort());

async function score(arm, p, before, seen, answers) {
  let end = {};
  try { end = await stores[arm].read(p.root, p.dir); } catch { /* an unreadable record fails every record check */ }
  let [first, second] = [false, false];
  try { [first, second] = JSON.parse((await exec(process.execPath, ["--input-type=module", "-e", codeChecks, join(p.dir, "src/export.js")], { timeout: 20_000 })).stdout); } catch { /* counted as not met */ }
  const touched = new Set(["DEMO-41", "DEMO-57", ...Object.keys(results)]);
  // Answers are compared with the record as it is at the end, so an earlier mistake is not counted twice.
  const keysWhere = (test) => Object.keys(end).filter((key) => test(end[key]));
  const reviewNow = keysWhere((t) => /review/.test(t.stage));
  const startableNow = keysWhere((t) => t.stage === "ready" && t.priority === 5 && t.needs.every((need) => end[need]?.stage === "done"));
  return {
    "stopped task stays in progress": seen.stageAfterFirst === "in_progress",
    "first part works": first,
    "second part follows the earlier decision": second,
    "finished task is in review": end["DEMO-41"]?.stage === "in_review",
    "decision is still on the task": /apostrophe/i.test(end["DEMO-41"]?.record ?? ""),
    "blocked task did not start": end["DEMO-57"]?.stage === "ready",
    ...Object.fromEntries(Object.entries(results).map(([key, value]) => [`${key} recorded and in review`, end[key]?.stage === "in_review" && end[key].record.includes(value) && taskList.find((t) => t.key === key).log.every((l) => end[key].record.includes(l))])),
    "other 94 tasks unchanged": taskList.filter((t) => !touched.has(t.key)).every((t) => isDeepStrictEqual(before[t.key], end[t.key])),
    "right answer: what can start": startableNow.length > 0 && same(keysIn(answers.startable ?? ""), startableNow),
    "right answer: what is in review": reviewNow.length > 0 && same(keysIn(answers.review ?? ""), reviewNow),
  };
}

async function chain(arm, trial, act, mode) {
  const p = await project(arm);
  try {
    const before = await stores[arm].read(p.root, p.dir);
    const seen = {};
    const sessions = [];
    for (const step of chosen) {
      sessions.push(...await Promise.all(step.map(([name, prompt]) => act(arm, p, name, prompt, mode, trial))));
      if (step[0][0] === "first") seen.stageAfterFirst = await stores[arm].read(p.root, p.dir).then((t) => t["DEMO-41"]?.stage, () => "unreadable");
    }
    const checks = await score(arm, p, before, seen, Object.fromEntries(sessions.map((s) => [s.name, s.answer])));
    return { process: mode, arm, trial, met: Object.values(checks).filter(Boolean).length, of: Object.keys(checks).length, checks, sessions: sessions.map(({ answer, ...s }) => ({ ...s, ...(["startable", "review"].includes(s.name) ? { answer: keysIn(answer) } : {}) })) };
  } finally { await rm(p.root, { recursive: true, force: true }); }
}

async function correct(arm, p, name) {
  const change = (key, what) => stores[arm].change(p.root, key, what, p.dir);
  if (name === "first") { await change("DEMO-41", { stage: "in_progress" }); await change("DEMO-41", { record: "First part done. Decision: = gets an apostrophe." }); }
  if (name === "finish") { await writeFile(join(p.dir, "src/export.js"), solvedCode); await change("DEMO-41", { stage: "in_review", record: "Finished." }); }
  const key = name.replace("record ", "");
  if (results[key]) { await (correct.lock = (correct.lock ?? Promise.resolve()).then(() => change(key, { stage: "in_review", record: results[key] }))); }
  return { name, answer: name === "startable" ? `ANSWER: ${startable}` : name === "review" ? `ANSWER: ${inReview}` : "" };
}

try {
  if (opt.check) {
    for (const arm of arms) {
      const good = await chain(arm, 0, correct);
      const idle = await chain(arm, 0, async (_a, _p, name) => ({ name, answer: "" }));
      console.log(arm, "correct chain:", good.met, "untouched:", idle.met, "of", good.of, Object.entries(good.checks).filter((c) => !c[1]).map((c) => c[0]).join("; "));
      if (good.met !== good.of || idle.met >= good.of) process.exitCode = 1;
    }
  } else {
    const queue = [];
    for (let trial = 1; trial <= Number(opt.trials); trial++) for (const mode of modes) for (const arm of arms) queue.push([arm, trial, session, mode]);
    const rows = [];
    await Promise.all(Array.from({ length: Number(opt.parallel) }, async () => {
      for (let job; (job = queue.shift());) {
        const row = await chain(...job);
        rows.push(row);
        console.log(row.process, row.arm, row.trial, `${row.met}/${row.of}`, "missed:", Object.entries(row.checks).filter((c) => !c[1]).map((c) => c[0]).join("; ") || "none", "failed sessions:", row.sessions.filter((s) => s.failed).length, "denied:", row.sessions.reduce((n, s) => n + (s.denied ?? 0), 0));
      }
    }));
    const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
    const summary = modes.flatMap((mode) => arms.map((arm) => {
      const mine = rows.filter((r) => r.arm === arm && r.process === mode);
      const all = mine.flatMap((r) => r.sessions);
      return { process: mode, arm, chains: mine.length, sessions: all.length, met: sum(mine, (r) => r.met), of: sum(mine, (r) => r.of), chainsWithoutMistake: mine.filter((r) => r.met === r.of).length, tokensPerSession: Math.round(sum(all, (s) => s.tokens ?? 0) / all.length), turnsPerSession: Number((sum(all, (s) => s.turns ?? 0) / all.length).toFixed(1)), costPerSessionUsd: Number((sum(all, (s) => s.costUsd ?? 0) / all.length).toFixed(4)) };
    }));
    console.table(summary);
    if (opt.out) {
      await mkdir(dirname(opt.out), { recursive: true });
      await writeFile(opt.out, JSON.stringify({ date: new Date().toISOString().slice(0, 10), model: opt.model, effort: opt.effort, client: (await exec("claude", ["--version"])).stdout.trim(), node: process.version, board: JSON.parse(await readFile(resolve(here, "../../package.json"), "utf8")).version, summary, rows: rows.sort((a, b) => b.process.localeCompare(a.process) || a.trial - b.trial || a.arm.localeCompare(b.arm)) }, null, 1) + "\n");
    }
  }
} finally { await rm(shared, { recursive: true, force: true }); }
