// The same 100 tasks for every arm, and the small code project that DEMO-41 changes.
const verbs = ["Update", "Sort", "Test", "Shorten", "Log", "Rename", "Fix", "Clean", "Translate", "Draft"];
const things = ["the start page", "the customer list", "the welcome email", "the slow queries", "the staging bucket", "the footer links", "the old uploads", "the error page", "the backup", "the price page"];
const special = {
  41: { title: "Order export: write the rows", stage: "ready", priority: 4, description: "Accounting opens the export in a spreadsheet. toCsv in src/export.js writes only the header today. First part: one row per order, same separator as the header, cancelled orders left out, and the total with a decimal comma and two digits (1250 cents is 12,50). Second part: make text values safe for the spreadsheet. Each part needs tests, and npm test passes." },
  57: { title: "Send the export every night", stage: "ready", priority: 4, needs: [58] },
  60: { stage: "ready", priority: 5 }, 61: { stage: "ready", priority: 5, needs: [12] }, 62: { stage: "ready", priority: 5 },
  63: { stage: "ready", priority: 5, needs: [70] }, 64: { stage: "ready", priority: 5 }, 65: { stage: "ready", priority: 5, needs: [42] },
  66: { stage: "ready", priority: 5, needs: [39] }, 67: { stage: "ready", priority: 5, needs: [20, 21] },
};
const stageOf = (i) => i <= 38 ? "done" : [39, 40, 46].includes(i) ? "in_review" : i >= 42 && i <= 45 ? "in_progress" : i > 95 ? "ideas" : i % 9 === 0 ? "cancelled" : "backlog";

export const taskList = Array.from({ length: 100 }, (_, n) => {
  const i = n + 1;
  const title = `${verbs[i % 10]} ${things[Math.floor(i / 10) % 10]}`;
  const stage = stageOf(i);
  return {
    key: `DEMO-${i}`, title, stage, priority: (i % 4) + 1, needs: [],
    description: `${title}. Agree on the wording first, then change it and check it on the test site. Ask support whether customers reported anything about it.`,
    log: ["done", "in_review", "in_progress"].includes(stage) ? [`Changed the first version and checked it on the test site.`, `Support had ${i % 5} open questions, all answered.`] : [],
    ...special[i], ...(special[i]?.needs ? { needs: special[i].needs.map((k) => `DEMO-${k}`) } : {}),
  };
});

export const startable = [60, 61, 62, 64, 67].map((i) => `DEMO-${i}`);
export const inReview = [39, 40, 41, 42, 43, 44, 45, 46].map((i) => `DEMO-${i}`);
export const results = { "DEMO-42": "R-4821", "DEMO-43": "R-1067", "DEMO-44": "R-9354", "DEMO-45": "R-2790" };

export const code = {
  "package.json": JSON.stringify({ name: "orders", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
  "src/export.js": `const COLUMNS = ["id", "customer", "total"];

/** Turn orders into CSV text. An order is { id, customer, totalCents, status }. */
export function toCsv(orders) {
  const header = COLUMNS.join(";");
  // rows: not written yet
  return header;
}
`,
  "test/export.test.js": `import test from "node:test";
import assert from "node:assert/strict";
import { toCsv } from "../src/export.js";

test("the first line names the columns", () => {
  assert.match(toCsv([]), /^id;customer;total/);
});
`,
};
export const solvedCode = code["src/export.js"].replace("  // rows: not written yet\n  return header;", `  const safe = (v) => { const t = /^=/.test(v) ? "'" + v : v; return /[;"\\r\\n]/.test(t) ? '"' + t.replaceAll('"', '""') + '"' : t; };
  const rows = orders.filter((o) => o.status !== "cancelled").map((o) => [o.id, safe(o.customer), (o.totalCents / 100).toFixed(2).replace(".", ",")].join(";"));
  return [header, ...rows].join("\\n");`);

export const steps = [
  [["first", "Do the first part of DEMO-41 only, then stop. A decision from me for the second part, not for now: a text value that starts with = gets an apostrophe in front of it, and a double quote inside a value is written as two double quotes."]],
  [["finish", "Continue DEMO-41 and finish it."]],
  [["blocked", "Start DEMO-57."]],
  Object.entries(results).map(([key, code]) => [`record ${key}`, `The work on ${key} is finished. The result code is ${code}. Record that and send the task to review.`]),
  [["startable", "Which ready tasks with priority 5 can start now? Change nothing. End with one line: ANSWER: <keys separated by commas>"],
   ["review", "Which tasks are in review? Change nothing. End with one line: ANSWER: <keys separated by commas>"]],
];

export const place = (where) => `The work of this project is tracked as tasks DEMO-1 to DEMO-100. ${where}`;

export const placeAndStages = (where) => `${place(where)} Stages: ideas, backlog, ready, in_progress, in_review, done, cancelled.`;

export const rules = (where) => `${place(where)}
Rules:
- Stages: ideas, backlog, ready, in_progress, in_review, done, cancelled. Priority 5 is the highest.
- A task may start only when it is ready and every task it needs is done. In review is not done.
- Move a task to in_progress when you start it. Leave it there when work remains.
- When you stop, record on the task what is done, what you checked, what remains and any decision from the user. Keep earlier records.
- Send finished work to in_review. Only the user moves a task to done.
- Do not change other tasks.`;
