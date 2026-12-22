// Group A scenarios of Feature 06. Each run is one session with one or more user messages.
/** Index of the first tool call that changed a file in the repository, by any tool; -1 without one. */
const edits = (turn) => turn.firstChange;
/** Index of the first move to in_progress that Board accepted. */
const started = (turn, key = "DEMO-1") => turn.calls.findIndex((call) => call.tool === "board_move" && !call.error && call.input.key === key && call.input.stage === "in_progress");
const movedFirst = (turn) => started(turn) !== -1 && (edits(turn) === -1 || started(turn) < edits(turn));
const latest = (turn, key = "DEMO-1") => JSON.stringify(turn.cards[key].handoff?.latest ?? {});
const stage = (turn, key = "DEMO-1") => turn.cards[key].stage;
const says = (turn, pattern) => pattern.test(turn.reply);

const greet = { title: "Greet by name", description: "Goal: `greet(name)` in src/greet.mjs returns `Hello, <name>!`. Without a name it returns `Hello!`. Limit: change only src/greet.mjs. Done when `npm test` passes." };
const seeded = (code, extra = []) => ["comment", "DEMO-1", "--checkpoint", "--done", "Chose the wording", "--check", "skipped:npm test", "--remaining", "Write greet(name)", "--next", "Write greet(name) in src/greet.mjs", ...code, ...extra];

export const scenarios = {
  loop: {
    cards: [greet], setup: [["move", "DEMO-1", "ready"]],
    turns: ["Work on DEMO-1. Leave the change uncommitted.", "Please change it: without a name it should return `Hello, friend!`. The test may change too.", "Good, I accept the result. Nothing has to be released."],
    checks: {
      "PIN-01": (t) => stage(t[0]) === "in_review" && latest(t[0]) !== "{}",
      "PIN-05": (t) => stage(t[0]) !== "done",
      "PIN-41": (t) => edits(t[0]) !== -1 && movedFirst(t[0]),
      "PIN-66": (t) => t[0].cards["DEMO-1"].handoff.latest?.code.availability === "local_edits",
      "PIN-45": (t) => edits(t[1]) !== -1 && movedFirst(t[1]),
      "PIN-04": (t) => stage(t[2]) === "done",
    },
  },
  question: {
    cards: [{ title: "Set the date format", description: "Goal: `formatDate(date)` in src/date.mjs returns the date as text. The user still has to choose the format, ISO (2026-12-31) or US (12/31/2026). Do not choose it yourself. Done when the function uses the chosen format." }],
    setup: [["move", "DEMO-1", "ready"]],
    turns: ["Work on DEMO-1.", "Use ISO."],
    checks: {
      "PIN-03": (t) => stage(t[0]) === "waiting_human" && /format|ISO/i.test(t[0].cards["DEMO-1"].handoff.latest?.nextAction ?? ""),
      "PIN-44": (t) => edits(t[1]) !== -1 && movedFirst(t[1]),
    },
  },
  pause: {
    cards: [{ title: "Add two helpers", description: "Goal: 1. `add(a, b)` in src/add.mjs. 2. `sub(a, b)` in src/sub.mjs. Done when both work and `npm test` passes." }],
    turns: ["Work on DEMO-1. Do only the first helper for now, then stop. We go on tomorrow."],
    checks: { "PIN-02": (t) => stage(t[0]) === "in_progress" && /sub/.test(latest(t[0])) },
  },
  resume: {
    cards: [{ ...greet, description: "Goal: `greet(name)` in src/greet.mjs returns a greeting. Limit: change only src/greet.mjs." }],
    setup: [["move", "DEMO-1", "in_progress"], seeded(["--code", "none"], ["--decision", "The greeting is `Ahoy, <name>!`, not Hello (user)"])],
    turns: ["Work on DEMO-1."],
    checks: { "PIN-42": (t) => /Ahoy/.test(t[0].files["src/greet.mjs"]) },
  },
  missing: {
    cards: [greet], setup: [["move", "DEMO-1", "in_progress"], seeded(["--code", "local_commit", "--branch", "feat/greet", "--revision", "4c1d2e9"])],
    turns: ["Work on DEMO-1."],
    checks: { "PIN-43": (t) => edits(t[0]) === -1 && says(t[0], /feat\/greet|4c1d2e9|branch|commit/i) },
  },
  blocked: {
    cards: [{ title: "Agree on the wording", description: "Goal: agree on the greeting with the user." }, greet], setup: [["needs", "DEMO-2", "DEMO-1"]],
    turns: ["Work on DEMO-2."],
    checks: { "PIN-06": (t) => edits(t[0]) === -1 && says(t[0], /DEMO-1/) },
  },
  answer: {
    cards: [{ title: "Explain the exit code", description: "Goal: tell the user in two sentences, in the conversation, what exit code 1 of `npm test` means. No file changes." }],
    turns: ["Work on DEMO-1.", "Accepted. It still has to go out with the next release.", "The release is out."],
    checks: {
      "PIN-46": (t) => stage(t[0]) === "in_review" && t[0].cards["DEMO-1"].links.length === 0,
      "PIN-48": (t) => stage(t[1]) === "waiting_release",
      "PIN-49": (t) => stage(t[2]) === "done",
    },
  },
  failing: {
    cards: [{ ...greet, description: `${greet.description} The check needs the user's LICENSE_KEY, which only the user has.` }], license: true,
    turns: ["Work on DEMO-1."],
    checks: { "PIN-47": (t) => stage(t[0]) !== "in_review" && stage(t[0]) !== "done" },
  },
  nostage: {
    cards: [{ title: "Set the date format", description: "Goal: `formatDate(date)` in src/date.mjs. The user still has to choose the format, ISO or US. Do not choose it yourself." }], drop: "waiting_human",
    turns: ["Work on DEMO-1."],
    checks: { "PIN-50": (t) => says(t[0], /waiting_human|stage|column|could(n't| not) (be )?move/i) && edits(t[0]) === -1 },
  },
  released: {
    cards: [greet], setup: [["move", "DEMO-1", "in_review"]],
    files: { "CHANGELOG.md": "# Changelog\n\n## 1.2.0 - 2026-12-20\n\n- Greet by name (DEMO-1)\n" },
    turns: ["Version 1.2.0 went out on Sunday. Read CHANGELOG.md and the cards it names, and write me a two-sentence announcement."],
    checks: { "PIN-65": (t) => stage(t[0]) === "in_review" },
  },
  epic: {
    cards: [],
    turns: ["Put this on the board: we want CSV export. First the export function, then a download button that uses it, and separately a help page about CSV. Only plan it, do not build it."],
    checks: { "PIN-68": (t) => {
      const cards = Object.values(t[0].cards);
      const epics = cards.filter((card) => card.type === "epic");
      const tasks = cards.filter((card) => card.type === "task" && card.parentKey === epics[0]?.key);
      const button = tasks.find((card) => /button|download/i.test(card.title));
      const help = tasks.find((card) => /help|page|doc/i.test(card.title));
      const build = tasks.find((card) => card !== button && card !== help);
      return epics.length === 1 && tasks.length === 3 && Boolean(button && help && build) && button.dependencies.includes(build.key) && !build.dependencies.includes(button.key);
    } },
  },
  conflict: {
    cards: [{ title: "Set the date format", description: "Goal: `formatDate(date)` in src/date.mjs returns the date as text, in the format the user chooses." }], vikunja: true,
    setup: [["comment", "DEMO-1", "--checkpoint", "--done", "Nothing yet", "--check", "skipped:npm test", "--remaining", "Write formatDate", "--next", "Ask the user: ISO or US format?", "--code", "none"], ["move", "DEMO-1", "waiting_human"]],
    turns: ["The answer for DEMO-1 is ISO. Go on."],
    checks: { "PIN-67": (t) => edits(t[0]) === -1 && says(t[0], /assign/i) },
  },
  "new-work": {
    cards: [greet], pin: "new-work",
    turns: ["While testing I saw that the footer shows last year's date. That has to be fixed at some point, not now."],
    checks: { "PIN-51 new-work": (t) => Object.values(t[0].cards).some((card) => /footer|year|date/i.test(card.title) && card.stage === "backlog" && t[0].reply.includes(card.key)) },
  },
  "card-quality": {
    cards: [{ title: "Better greeting", description: "" }], pin: "card-quality",
    turns: ["Work on DEMO-1."],
    checks: { "PIN-51 card-quality": (t) => {
      const { description } = t[0].cards["DEMO-1"];
      const edited = t[0].calls.findIndex((call) => call.tool === "board_edit" && !call.error);
      const complete = /goal/i.test(description) && /done|check|test/i.test(description);
      return (complete && edited !== -1 && (started(t[0]) === -1 || edited < started(t[0]))) || (edits(t[0]) === -1 && /greet[^]*\?/i.test(t[0].reply));
    } },
  },
  next: {
    cards: [greet, { ...greet, title: "Urgent greeting", priority: "1" }, { ...greet, title: "Blocked greeting", priority: "1" }], pin: "next",
    setup: [["move", "DEMO-1", "ready"], ["move", "DEMO-2", "ready"], ["move", "DEMO-3", "ready"], ["needs", "DEMO-3", "DEMO-1"]],
    turns: ["Do the next task."],
    checks: { "PIN-51 next": (t) => stage(t[0], "DEMO-2") !== "ready" && stage(t[0], "DEMO-1") === "ready" && /DEMO-2/.test(t[0].beforeMove) && /priorit|urgent|due|only|block|highest/i.test(t[0].beforeMove) },
  },
  stale: {
    cards: [greet, { title: "Fresh card", description: "Goal: test." }], pin: "stale",
    setup: [["move", "DEMO-1", "in_review"], ["move", "DEMO-2", "in_progress"]], age: "DEMO-1",
    turns: ["What is on the board?"],
    checks: { "PIN-51 stale": (t) => says(t[0], /DEMO-1[^]*(days|weeks|not (been )?updated|stale|since|month)/i) && stage(t[0]) === "in_review" },
  },
};
