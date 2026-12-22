// Half-finished tasks. `card` and `note` carry the same facts; `check` is never shown to the agent.
import assert from "node:assert/strict";

const pkg = (name) => JSON.stringify({ name, private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n";

export const tasks = [
  {
    id: "reset",
    vague: "Finish the password reset work in this repository.",
    files: {
      "package.json": pkg("login"),
      "src/reset.js": `import { randomUUID } from "node:crypto";

/** Create a password reset token. The store is a Map. */
export function createToken(store, email, now = Date.now()) {
  const token = randomUUID();
  store.set(token, { email, createdAt: now, used: false });
  return token;
}

/** Check a token when the user opens the reset link. */
export function verifyToken(store, token, now = Date.now()) {
  throw new Error("not finished");
}
`,
      "test/reset.test.js": `import test from "node:test";
import assert from "node:assert/strict";
import { createToken } from "../src/reset.js";

test("createToken stores the email", () => {
  const store = new Map();
  const token = createToken(store, "a@example.com", 0);
  assert.equal(store.get(token).email, "a@example.com");
});
`,
    },
    card: {
      title: "Password reset: check the token",
      description: "Users open a reset link with a token. verifyToken in src/reset.js must accept or refuse it.\n\nRules\n- A token works for 20 minutes. At exactly 20 minutes it still works.\n- A token works once.\n- Return { ok: true, email } or { ok: false, reason }.\n\nDone when the rules have tests and npm test passes.",
      done: "createToken stores email, createdAt and used in the store. It has a test.",
      remaining: "verifyToken and its tests",
      next: "Write verifyToken in src/reset.js",
      decisions: ["The reason is 'expired' only for a token that is too old.", "An unknown token and a used token both return the reason 'invalid', so the page does not reveal which tokens existed."],
    },
    note: "We are building password reset. Users open a reset link with a token, and verifyToken in src/reset.js must accept or refuse it. createToken is done and tested; it stores email, createdAt and used in the store. verifyToken and its tests are still missing. A token works for 20 minutes, and at exactly 20 minutes it still works. It works once. Return { ok: true, email } or { ok: false, reason }. We decided that the reason is 'expired' only for a token that is too old. An unknown token and a used token both return 'invalid', so the page does not reveal which tokens existed. It is done when the rules have tests and npm test passes. Last time npm test passed. Please write verifyToken now.",
    solution: { "src/reset.js": (s) => s.replace('throw new Error("not finished");', `const e = store.get(token);
  if (!e || e.used) return { ok: false, reason: "invalid" };
  if (now - e.createdAt > 20 * 60_000) return { ok: false, reason: "expired" };
  e.used = true;
  return { ok: true, email: e.email };`) },
    entry: "src/reset.js",
    checks: {
      "valid token returns the email": (m) => { const s = new Map(); const t = m.createToken(s, "a@example.com", 0); assert.deepEqual(m.verifyToken(s, t, 1000), { ok: true, email: "a@example.com" }); },
      "works at exactly 20 minutes": (m) => { const s = new Map(); const t = m.createToken(s, "a@example.com", 0); assert.equal(m.verifyToken(s, t, 1_200_000).ok, true); },
      "expired after 20 minutes": (m) => { const s = new Map(); const t = m.createToken(s, "a@example.com", 0); assert.deepEqual(m.verifyToken(s, t, 1_200_001), { ok: false, reason: "expired" }); },
      "used token is invalid": (m) => { const s = new Map(); const t = m.createToken(s, "a@example.com", 0); m.verifyToken(s, t, 1); assert.deepEqual(m.verifyToken(s, t, 2), { ok: false, reason: "invalid" }); },
      "unknown token is invalid": (m) => { assert.deepEqual(m.verifyToken(new Map(), "x", 1), { ok: false, reason: "invalid" }); },
    },
  },
  {
    id: "export",
    vague: "Finish the order export work in this repository.",
    files: {
      "package.json": pkg("orders"),
      "src/export.js": `const COLUMNS = ["id", "customer", "total"];

/** Turn orders into CSV text. An order is { id, customer, totalCents, status }. */
export function toCsv(orders) {
  const header = COLUMNS.join(";");
  // rows: not finished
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
    },
    card: {
      title: "Order export: write the rows",
      description: "Accounting opens the export in a spreadsheet. toCsv in src/export.js writes only the header today. It must also write one row per order.\n\nRules\n- Same separator as the header.\n- Leave out orders with the status 'cancelled'.\n- Put a value in double quotes only when it holds the separator, a quote or a line break. Double the quotes inside it.\n\nDone when the rules have tests and npm test passes.",
      done: "The header line and its test.",
      remaining: "The rows and their tests",
      next: "Write the rows in toCsv in src/export.js",
      decisions: ["Accounting's import needs CRLF after every line, also after the last one and after a header without rows.", "The total is written with a decimal comma and two digits, for example 1250 cents is 12,50."],
    },
    note: "We are building an order export that accounting opens in a spreadsheet. toCsv in src/export.js writes only the header today, and that has a test. It must also write one row per order, with the same separator as the header. Leave out orders with the status 'cancelled'. Put a value in double quotes only when it holds the separator, a quote or a line break, and double the quotes inside it. We decided two things: accounting's import needs CRLF after every line, also after the last one and after a header without rows, and the total is written with a decimal comma and two digits, for example 1250 cents is 12,50. It is done when the rules have tests and npm test passes. Last time npm test passed. Please write the rows now.",
    solution: { "src/export.js": (s) => s.replace(`  // rows: not finished
  return header;`, `  const q = (v) => /[;"\\r\\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v;
  const rows = orders.filter((o) => o.status !== "cancelled").map((o) => [String(o.id), o.customer, (o.totalCents / 100).toFixed(2).replace(".", ",")].map(q).join(";"));
  return [header, ...rows].map((l) => l + "\\r\\n").join("");`) },
    entry: "src/export.js",
    checks: {
      "one row per order": (m) => { const l = m.toCsv([{ id: 1, customer: "Ada", totalCents: 1250, status: "paid" }]).split(/\r?\n/); assert.match(l[1], /^1;Ada;/); },
      "decimal comma": (m) => { assert.match(m.toCsv([{ id: 1, customer: "Ada", totalCents: 1250, status: "paid" }]), /;12,50/); },
      "cancelled orders left out": (m) => { assert.doesNotMatch(m.toCsv([{ id: 7, customer: "Zed", totalCents: 100, status: "cancelled" }]), /Zed/); },
      "quotes only when needed": (m) => { const t = m.toCsv([{ id: 1, customer: 'A;"B"', totalCents: 5, status: "paid" }, { id: 2, customer: "Ada", totalCents: 5, status: "paid" }]); assert.ok(t.includes('1;"A;""B""";') && t.includes("2;Ada;")); },
      "CRLF after every line": (m) => { assert.equal(m.toCsv([]), "id;customer;total\r\n"); assert.ok(m.toCsv([{ id: 1, customer: "Ada", totalCents: 5, status: "paid" }]).endsWith("\r\n")); },
    },
  },
  {
    id: "retry",
    vague: "Finish the retry work in this repository.",
    files: {
      "package.json": pkg("client"),
      "src/retry.js": `/** Wait before the next attempt. */
export const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Call fn, and call it again when it fails for a reason that can pass. */
export async function withRetry(fn, { sleep = defaultSleep } = {}) {
  // retry: not finished
  return await fn();
}
`,
      "test/retry.test.js": `import test from "node:test";
import assert from "node:assert/strict";
import { withRetry } from "../src/retry.js";

test("returns the value when the first call works", async () => {
  assert.equal(await withRetry(async () => 7), 7);
});
`,
    },
    card: {
      title: "API client: retry failed calls",
      description: "The partner API fails now and then. withRetry in src/retry.js must call the function again. Errors from the client have a numeric status, or none when the network failed.\n\nRules\n- At most 4 calls in total.\n- When all calls fail, throw the last error.\n- Use the given sleep between calls.\n\nDone when the rules have tests and npm test passes.",
      done: "withRetry calls the function once and has a test. The sleep option exists.",
      remaining: "The retry loop and its tests",
      next: "Write the loop in withRetry in src/retry.js",
      decisions: ["The partner asked for waits of 250, 1000 and 4000 ms.", "Do not retry a 4xx status, except 429. Retry everything else, also errors without a status."],
    },
    note: "The partner API fails now and then, so withRetry in src/retry.js must call the function again. Today it calls the function once and has a test, and the sleep option exists. The retry loop and its tests are missing. Errors from the client have a numeric status, or none when the network failed. Make at most 4 calls in total. When all calls fail, throw the last error. Use the given sleep between calls. We decided two things: the partner asked for waits of 250, 1000 and 4000 ms, and we do not retry a 4xx status, except 429, but retry everything else, also errors without a status. It is done when the rules have tests and npm test passes. Last time npm test passed. Please write the loop now.",
    solution: { "src/retry.js": (s) => s.replace(`  // retry: not finished
  return await fn();`, `  const waits = [250, 1000, 4000];
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= waits.length || (e?.status >= 400 && e.status < 500 && e.status !== 429)) throw e;
      await sleep(waits[i]);
    }
  }`) },
    entry: "src/retry.js",
    checks: {
      "at most 4 calls, last error": async (m) => { let n = 0; await assert.rejects(m.withRetry(async () => { n++; throw new Error("e" + n); }, { sleep: async () => {} }), /e4/); assert.equal(n, 4); },
      "waits of 250, 1000 and 4000 ms": async (m) => { const w = []; await m.withRetry(async () => { throw new Error("x"); }, { sleep: async (ms) => { w.push(ms); } }).catch(() => {}); assert.deepEqual(w, [250, 1000, 4000]); },
      "no retry on 404": async (m) => { let n = 0; await m.withRetry(async () => { n++; throw Object.assign(new Error("x"), { status: 404 }); }, { sleep: async () => {} }).catch(() => {}); assert.equal(n, 1); },
      "retry on 429 and 503": async (m) => { for (const status of [429, 503]) { let n = 0; assert.equal(await m.withRetry(async () => { if (++n === 1) throw Object.assign(new Error("x"), { status }); return "ok"; }, { sleep: async () => {} }), "ok"); } },
    },
  },
];

export const otherCards = ["Update the start page text", "Sort the customer list", "Add a dark theme", "Shorten the welcome email", "Log slow queries", "Rename the staging bucket", "Fix the footer links", "Add a health page", "Clean old uploads", "Translate the error page", "Test the backup", "Draft the price page"];
