import * as assert from "node:assert/strict";
import { it } from "node:test";
import { runDoctorCommand } from "../src/commands/doctor.js";
import {
  runAddCommand, runCheckpointCommand, runCommentCommand, runEditCommand, runListCommand, runMoveCommand, runNeedsCommand, runShowCommand,
  runTransferCommand,
} from "../src/commands/tasks.js";
import { isBoardError } from "../src/domain/errors.js";
import type { FakeIssue } from "./helpers/fake-github.js";
import { withFakeBoard } from "./helpers/github.js";
import { McpTestClient } from "./helpers/mcp-client.js";
import { runCli } from "./helpers/boards.js";

/** GitHub-specific behavior of cards, stages, relations and failures (feature 07), on the stand-in. */

const fails = (code: string, ...fragments: (string | RegExp)[]) => (err: unknown): boolean => {
  assert.ok(isBoardError(err), String(err));
  assert.equal(err.code, code, err.message);
  for (const fragment of fragments) {
    assert.ok(typeof fragment === "string" ? err.message.includes(fragment) : fragment.test(err.message), err.message);
  }
  return true;
};

const LIMIT = { status: 403, body: { message: "API rate limit exceeded" }, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1798000000" } };
const isRepositoryCheck = (method: string, path: string): boolean => method === "GET" && /^\/repos\/[^/]+\/[^/]+$/.test(path);

// ---------------------------------------------------------------- private only

it("GH-18, GH-22, GH-23: a repository that became public is readable with a warning and never written", async () => {
  await withFakeBoard(async ({ repository, home, pathOptions, issue }) => {
    const card = issue({ labels: ["stage:ready"] });
    const client = await McpTestClient.start(["--access", "write"], pathOptions.env);
    try {
      const comment = { key: "BOARD-1", body: "Note", agentModel: "Test" };
      assert.equal((await client.call("board_comment", comment)).isError, false);
      Object.assign(repository, { private: false, visibility: "public" });
      const refused = await client.call("board_comment", comment);
      assert.equal(refused.isError, true);
      assert.match(refused.content[0]!.text, /not private/);
      assert.equal(card.comments.length, 1);
    } finally {
      await client.close();
    }
    const shown = await runShowCommand({ cardKey: "BOARD-1", pathOptions });
    assert.ok(shown.card.providerWarnings?.some((entry) => entry.code === "REPOSITORY_NOT_PRIVATE"));
    const listed = await runListCommand({ pathOptions });
    assert.equal(listed.cards.length, 1);
    assert.equal(listed.warnings?.[0]?.code, "REPOSITORY_NOT_PRIVATE");
    assert.match((await runCli(["list"], { ...home, env: pathOptions.env })).stdout, /Warning: .*no longer private/);
    const check = (await runDoctorCommand({ pathOptions })).checks.find((entry) => entry.id === "connectivity");
    assert.equal(check?.status, "fail");
    assert.match(check.message, /no longer private/);
  });
});

it("GH-19: one operation asks for the repository once", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    issue({ labels: ["stage:ready"] });
    await runMoveCommand({ cardKey: "BOARD-1", toStage: "in_progress", pathOptions });
    assert.equal(github.requests.filter(({ method, path }) => isRepositoryCheck(method, path)).length, 1);
    assert.equal(github.writes().length, 1);
  });
});

it("GH-20: a transfer checks the repository again after the confirmation", async () => {
  await withFakeBoard(async ({ repository, pathOptions, issue }) => {
    const card = issue({ labels: ["stage:in_progress"], assignees: ["octo"] });
    await assert.rejects(() => runTransferCommand({
      cardKey: "BOARD-1", toTarget: "second", isInteractive: true, pathOptions,
      confirmPrompt: async () => {
        repository.private = false;
        return true;
      },
    }), fails("ACCESS_DENIED", "not private"));
    assert.deepEqual(card.assignees, ["octo"]);
  });
});

it("GH-21, GH-24: without an answer about the repository nothing is read or written", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const card = issue({ title: "Before" });
    github.intercept = (method, path) => (isRepositoryCheck(method, path) ? { status: 503 } : undefined);
    await assert.rejects(() => runShowCommand({ cardKey: "BOARD-1", pathOptions }), fails("PROVIDER_ERROR"));
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-1", title: "After", pathOptions }), fails("PROVIDER_ERROR"));
    assert.equal(card.title, "Before");
    assert.deepEqual(github.matching(/\/issues/), []);
  });
});

it("GH-25, GH-26: another repository under the saved name and a rename are refused", async () => {
  await withFakeBoard(async ({ github, repository, pathOptions, issue }) => {
    issue();
    const id = repository.id;
    repository.id = 1;
    await assert.rejects(() => runListCommand({ pathOptions }), fails("CONFLICT", "different repository"));
    repository.id = id;
    github.requests.length = 0;
    github.intercept = (method, path) => (isRepositoryCheck(method, path) ? { status: 301, headers: { location: `${github.url}/repositories/${id}` } } : undefined);
    await assert.rejects(() => runListCommand({ pathOptions }), fails("CONFLICT", "renamed or moved", "update the connection"));
    assert.deepEqual(github.matching(/repositories|issues/), [], "the redirect is not followed");
  });
});

// ---------------------------------------------------------------- cards

it("GH-27, GH-28, GH-36, GH-39, GH-40: values and text come back as given, and edits keep Board's labels", async () => {
  await withFakeBoard(async ({ repository, pathOptions }) => {
    const description = "# Title\n\n<b>bold</b> & `code`\n\n\n- [ ] item\n\n```ts\nconst a = 1;\n```";
    const added = await runAddCommand({
      title: "Card", description, priority: 2, labels: ["bug"], stage: "ready", startDate: "2027-01-01", dueDate: "2027-01-15", pathOptions,
    });
    const { card } = await runShowCommand({ cardKey: added.card.key, pathOptions });
    assert.equal(card.description, description);
    assert.deepEqual([card.title, card.priority, card.startDate, card.dueDate, card.labels], ["Card", 2, "2027-01-01", "2027-01-15", ["bug"]]);

    await runEditCommand({ cardKey: card.key, labels: ["docs"], pathOptions });
    const edited = (await runShowCommand({ cardKey: card.key, pathOptions })).card;
    assert.deepEqual([edited.stage, edited.priority, edited.labels, edited.dueDate], ["ready", 2, ["docs"], "2027-01-15"]);
    assert.deepEqual(repository.issues[0]!.labels.toSorted(), ["docs", "priority:2", "stage:ready"]);

    assert.equal((await runAddCommand({ title: "Plain", pathOptions })).card.priority, 3);
  });
});

it("GH-29, GH-81: text saved again with Windows line endings keeps its fields and checkpoints", async () => {
  await withFakeBoard(async ({ repository, pathOptions }) => {
    const { key } = (await runAddCommand({ title: "Card", description: "One.\nTwo.", dueDate: "2027-01-15", pathOptions })).card;
    await runCheckpointCommand({
      cardKey: key, pathOptions,
      draft: { completed: "Work.", checks: [{ result: "skipped", name: "tests" }], remaining: "Rest.", nextAction: "Go on.", code: { availability: "local_edits" } },
    });
    const issue = repository.issues[0]!;
    issue.body = issue.body!.replaceAll("\n", "\r\n");
    issue.comments[0]!.body = issue.comments[0]!.body.replaceAll("\n", "\r\n");
    const { card } = await runShowCommand({ cardKey: key, pathOptions });
    assert.equal(card.dueDate, "2027-01-15");
    assert.equal(card.description, "One.\nTwo.");
    assert.equal(card.providerWarnings, undefined);
    assert.equal(card.handoff.latest?.nextAction, "Go on.");
  });
});

it("GH-30, GH-33, GH-34, GH-35, GH-37: a person's labels are read as they are and repaired on request", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    issue({ title: "By hand" });
    const conflicting = issue({ labels: ["priority:1", "priority:4"] });
    issue({ labels: ["bug", "stage:ready", "priority:2"] });
    const show = async (number: number) => (await runShowCommand({ cardKey: `BOARD-${number}`, pathOptions })).card;
    const plain = await show(1);
    assert.deepEqual([plain.title, plain.description, plain.priority, plain.stage], ["By hand", "", null, null]);
    const unclear = await show(2);
    assert.equal(unclear.priority, null);
    assert.match(unclear.providerWarnings![0]!.message, /priority:1, priority:4/);
    await runEditCommand({ cardKey: "BOARD-2", priority: 2, pathOptions });
    assert.deepEqual(conflicting.labels, ["priority:2"]);
    assert.deepEqual((await show(3)).labels, ["bug"]);
  });
});

it("GH-31, GH-32: pull requests are not cards", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    issue();
    issue();
    issue({ isPullRequest: true });
    const listed = await runListCommand({ pathOptions });
    assert.deepEqual([listed.cards.length, listed.total], [2, 2]);
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-3", title: "Changed", pathOptions }), fails("NOT_FOUND", "BOARD-3"));
    assert.deepEqual(github.writes(), []);
  });
});

it("GH-38, GH-41: labels that Board manages or GitHub cannot store are refused before any request", async () => {
  await withFakeBoard(async ({ github, repository, pathOptions, issue }) => {
    const card = issue({ labels: ["stage:ready"] });
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-1", addLabels: ["Stage:in_progress"], pathOptions }), fails("INVALID_ARGUMENT", "managed by Board"));
    await assert.rejects(() => runAddCommand({ title: "Long", labels: ["x".repeat(51)], pathOptions }), fails("INVALID_ARGUMENT", "50 characters"));
    assert.deepEqual(card.labels, ["stage:ready"]);
    assert.equal(repository.issues.length, 1);
    assert.deepEqual(github.writes(), []);
  });
});

it("labels that differ only in case are one label", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const card = issue({ labels: ["bug", "docs", "stage:ready"] });
    await runEditCommand({ cardKey: "BOARD-1", labels: ["bug", "BUG"], pathOptions });
    assert.deepEqual(card.labels.toSorted(), ["bug", "stage:ready"]);
    await runEditCommand({ cardKey: "BOARD-1", addLabels: ["New", "new"], pathOptions });
    assert.deepEqual(card.labels.toSorted(), ["New", "bug", "stage:ready"]);
    assert.deepEqual((await runAddCommand({ title: "Card", labels: ["ui", "UI"], pathOptions })).card.labels, ["ui"]);
  });
});

it("GH-42, GH-43: a list reads every page and fails instead of being cut off", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    for (let index = 0; index < 60; index += 1) issue();
    for (let index = 0; index < 100; index += 1) issue({ isPullRequest: true });
    const listed = await runListCommand({ pathOptions });
    assert.deepEqual([listed.cards.length, listed.total, listed.nextOffset], [50, 60, 50]);
    github.intercept = (_method, path) => (/[?&]page=2/.test(path) ? { status: 502 } : undefined);
    await assert.rejects(() => runListCommand({ pathOptions }), fails("PROVIDER_ERROR", "502"));
  });
});

it("GH-44: a list reads dependencies only for cards that have one", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const blocker = issue();
    for (let index = 0; index < 98; index += 1) issue();
    issue({ blockedBy: [blocker] });
    const listed = await runListCommand({ limit: 200, pathOptions });
    assert.equal(listed.cards.length, 100);
    assert.deepEqual(listed.cards.find((card) => card.key === "BOARD-100")?.dependencies, ["BOARD-1"]);
    assert.deepEqual(github.matching(/blocked_by/).map((entry) => /issues\/(\d+)/.exec(entry)![1]), ["100"]);
  });
});

it("GH-45: fields of a damaged block are not changed, and new text keeps the block", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const block = '```faber-board\n{"dueDate": \n```';
    const card = issue({ body: `Text\n\n${block}` });
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-1", dueDate: "2027-01-15", pathOptions }), fails("CONFLICT", "damaged"));
    assert.equal(card.body, `Text\n\n${block}`);
    await runEditCommand({ cardKey: "BOARD-1", description: "New", pathOptions });
    assert.equal(card.body, `New\n\n${block}`);
  });
});

it("GH-96: a project label filters one project", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    issue({ labels: ["project:alpha"] });
    issue({ labels: ["project:beta"] });
    assert.deepEqual((await runListCommand({ label: "project:alpha", pathOptions })).cards.map((card) => card.key), ["BOARD-1"]);
  });
});

// ---------------------------------------------------------------- stages

it("GH-46 to GH-49: moves set one stage label or the closed state", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const card = issue({ labels: ["bug", "stage:backlog"] });
    const move = async (toStage: "ready" | "in_review" | "done" | "cancelled" | "backlog") => {
      await runMoveCommand({ cardKey: "BOARD-1", toStage, pathOptions });
      return [card.state, card.state === "closed" ? card.state_reason : null, card.labels.toSorted()];
    };
    assert.deepEqual(await move("ready"), ["open", null, ["bug", "stage:ready"]]);
    assert.deepEqual(await move("in_review"), ["open", null, ["bug", "stage:in_review"]]);
    assert.deepEqual(await move("done"), ["closed", "completed", ["bug"]]);
    assert.deepEqual(await move("backlog"), ["open", null, ["bug", "stage:backlog"]]);
    assert.deepEqual(await move("cancelled"), ["closed", "not_planned", ["bug"]]);
  });
});

it("GH-50 to GH-56: the stage follows what people do on GitHub", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const cases: readonly [Partial<FakeIssue>, string | null][] = [
      [{ state: "closed", state_reason: "completed", labels: ["stage:in_review"] }, "done"],
      [{ state: "open", state_reason: "reopened", labels: ["stage:in_progress"], assignees: ["octo"] }, "in_progress"],
      [{ state: "closed", state_reason: null }, "done"],
      [{ state: "closed", state_reason: "duplicate" }, "cancelled"],
      [{}, null],
      [{ labels: ["stage:ready", "stage:in_review"] }, null],
      [{ labels: ["stage:done"] }, null],
    ];
    for (const [fields] of cases) issue(fields);
    for (const [index, [, stage]] of cases.entries()) {
      const { card } = await runShowCommand({ cardKey: `BOARD-${index + 1}`, pathOptions });
      assert.equal(card.stage, stage, card.key);
      if (index === 5) assert.match(card.providerWarnings![0]!.message, /stage:in_review, stage:ready/);
    }
    const unmapped = await runListCommand({ stage: "unmapped", pathOptions });
    assert.deepEqual(unmapped.cards.map((card) => card.key).toSorted(), ["BOARD-5", "BOARD-6", "BOARD-7"]);
  });
});

it("GH-57, GH-58: a move repairs several stage labels, but not on another account's active work", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const free = issue({ labels: ["stage:ready", "stage:in_review"] });
    const active = issue({ labels: ["stage:ready", "stage:in_progress"], assignees: ["second"] });
    await runMoveCommand({ cardKey: "BOARD-1", toStage: "backlog", pathOptions });
    assert.deepEqual(free.labels, ["stage:backlog"]);
    await assert.rejects(() => runMoveCommand({ cardKey: "BOARD-2", toStage: "backlog", pathOptions }), fails("CONFLICT", "second"));
    assert.deepEqual(active.labels, ["stage:ready", "stage:in_progress"]);
  });
});

// ---------------------------------------------------------------- dependencies and parents

it("GH-66 to GH-70: dependencies are GitHub's own and gate the start", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const card = issue({ labels: ["stage:ready"] });
    const blocker = issue({ labels: ["stage:ready"] });
    const relation = { cardKey: "BOARD-1", dependsOnKey: "BOARD-2", pathOptions };
    await runNeedsCommand({ ...relation, action: "add" });
    assert.deepEqual(card.blockedBy, [blocker]);
    assert.deepEqual((await runShowCommand({ cardKey: "BOARD-1", pathOptions })).card.dependencies, ["BOARD-2"]);
    const start = () => runMoveCommand({ cardKey: "BOARD-1", toStage: "in_progress", pathOptions });
    await assert.rejects(start, fails("CONFLICT", "BOARD-2"));
    Object.assign(blocker, { state: "closed", state_reason: "not_planned" });
    await assert.rejects(start, fails("CONFLICT", "BOARD-2"));
    await runNeedsCommand({ ...relation, action: "remove" });
    assert.deepEqual(card.blockedBy, []);
    assert.equal((await start()).card.stage, "in_progress");
  });
});

it("GH-71, GH-72, GH-79: any card can be a parent, and one in another repository is reported", async () => {
  await withFakeBoard(async ({ github, repository, pathOptions, issue }) => {
    const parent = (await runAddCommand({ title: "Parent", pathOptions })).card;
    const child = (await runAddCommand({ title: "Child", pathOptions })).card;
    await runEditCommand({ cardKey: child.key, parentKey: parent.key, pathOptions });
    assert.equal(repository.issues[1]!.parent, repository.issues[0]);
    await runEditCommand({ cardKey: child.key, parentKey: null, pathOptions });
    assert.equal(repository.issues[1]!.parent, null);

    issue({ parent: repository.issues[1]! });
    const byHand = (await runShowCommand({ cardKey: "BOARD-3", pathOptions })).card;
    assert.deepEqual([byHand.parentKey, byHand.providerWarnings], [child.key, undefined]);
    assert.ok((await runListCommand({ pathOptions })).cards.every((card) => card.providerWarnings === undefined));

    const other = github.addIssue(github.addRepository("octo/other"));
    issue({ parent: other });
    const external = (await runShowCommand({ cardKey: "BOARD-4", pathOptions })).card;
    assert.equal(external.parentKey, null);
    assert.match(external.providerWarnings![0]!.message, /octo\/other#1/);
  });
});

it("GH-103, GH-104, GH-105: a parent is refused when a cycle results or cannot be ruled out", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const top = issue();
    const low = issue({ parent: top });
    const card = issue();
    const setParent = (number: number, parent: number) => runEditCommand({ cardKey: `BOARD-${number}`, parentKey: `BOARD-${parent}`, pathOptions });
    await assert.rejects(() => setParent(1, 2), fails("CONFLICT", '"BOARD-2" is already below "BOARD-1"'));

    github.intercept = (method, path) => (method === "GET" && path.endsWith("/issues/1") ? { status: 404, body: { message: "Not Found" } } : undefined);
    await assert.rejects(() => setParent(3, 2), fails("CONFLICT", "Could not rule out a cycle", "BOARD-1"));
    github.intercept = () => undefined;

    top.parent = github.addIssue(github.addRepository("octo/other"));
    await assert.rejects(() => setParent(3, 2), fails("CONFLICT", "Could not rule out a cycle", "octo/other#1"));
    assert.deepEqual([github.writes(), card.parent], [[], null]);

    // A new card has nothing below it, so the same parent is safe for it.
    assert.equal((await runAddCommand({ title: "New", parentKey: "BOARD-2", pathOptions })).card.parentKey, "BOARD-2");

    // A cycle made elsewhere that does not include the card ends the check instead of repeating it.
    top.parent = low;
    assert.equal((await setParent(3, 2)).card.parentKey, "BOARD-2");
  });
});

it("a parent check keeps a change that another agent makes meanwhile", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const top = issue();
    issue({ parent: top });
    const card = issue({ body: "Before" });
    github.intercept = (method, path) => {
      if (method === "GET" && path.endsWith("/issues/1")) card.body = "Changed by another agent";
      return undefined;
    };
    const edited = (await runEditCommand({ cardKey: "BOARD-3", parentKey: "BOARD-2", dueDate: "2027-01-15", pathOptions })).card;
    assert.deepEqual([edited.description, edited.parentKey], ["Changed by another agent", "BOARD-2"]);
  });
});

it("GH-106: a saved change that cannot be read back is reported as saved", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const card = issue({ labels: ["stage:ready"] });
    issue();
    let written = false;
    github.afterWrite = () => { written = true; };
    github.intercept = (method) => (written && method === "GET" ? { status: 404, body: { message: "Not Found" } } : undefined);
    const saved = fails("WRITE_UNCERTAIN", "The change to BOARD-1 was saved", "Read BOARD-1 before retrying");
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-1", parentKey: "BOARD-2", pathOptions }), saved);
    assert.equal(card.parent?.number, 2);
    written = false;
    await assert.rejects(() => runMoveCommand({ cardKey: "BOARD-1", toStage: "in_review", pathOptions }), saved);
    assert.deepEqual(card.labels, ["stage:in_review"]);
  });
});

it("GH-73, GH-74, GH-78: a blocker in another repository blocks by its own name", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const other = github.addRepository("octo/other");
    github.tokens.get("test-token-octo")!.repositories.push("octo/other");
    const blocker = github.addIssue(other);
    issue();
    issue({ labels: ["stage:ready"], blockedBy: [blocker] });
    const shown = (await runShowCommand({ cardKey: "BOARD-2", pathOptions })).card;
    assert.deepEqual(shown.dependencies, [], "issue 1 of the other repository is not card 1");
    assert.match(shown.providerWarnings![0]!.message, /octo\/other#1/);
    await assert.rejects(() => runMoveCommand({ cardKey: "BOARD-2", toStage: "in_progress", pathOptions }), fails("CONFLICT", "octo/other#1"));
    Object.assign(blocker, { state: "closed", state_reason: "not_planned" });
    await assert.rejects(() => runMoveCommand({ cardKey: "BOARD-2", toStage: "done", pathOptions }), fails("CONFLICT", "octo/other#1"));
    Object.assign(blocker, { state_reason: "completed" });
    assert.equal((await runMoveCommand({ cardKey: "BOARD-2", toStage: "done", pathOptions })).card.stage, "done");
  });
});

it("GH-75, GH-76, GH-77: a blocker the token cannot read still blocks", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    issue({ labels: ["stage:ready"], blockedBy: [github.addIssue(github.addRepository("octo/hidden"))] });
    const { card } = await runShowCommand({ cardKey: "BOARD-1", pathOptions });
    assert.equal(card.providerWarnings?.[0]?.code, "BLOCKER_UNREADABLE");
    for (const toStage of ["in_progress", "done"] as const) {
      await assert.rejects(() => runMoveCommand({ cardKey: "BOARD-1", toStage, pathOptions }), fails("CONFLICT", "resolve or remove them on GitHub"));
    }
    assert.deepEqual(github.writes(), []);
  });
});

it("a blocker count that lags behind a removal is not taken for a hidden blocker", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const blocker = issue();
    const card = issue({ labels: ["stage:ready"], blockedBy: [blocker] });
    let empty = 0;
    github.intercept = (method, path) => {
      if (method !== "GET" || !path.includes("/issues/2/dependencies/blocked_by")) return undefined;
      empty += 1;
      if (empty === 2) card.blockedBy = [];
      return { status: 200, body: [] };
    };
    assert.equal((await runMoveCommand({ cardKey: "BOARD-2", toStage: "in_progress", pathOptions })).card.stage, "in_progress");
  });
});

// ---------------------------------------------------------------- comments and ownership

it("GH-80, GH-82: checkpoints and signed comments are read in a new session", async () => {
  await withFakeBoard(async ({ repository, pathOptions, issue }) => {
    issue();
    const session = await McpTestClient.start(["--access", "write"], pathOptions.env);
    try {
      assert.equal((await session.call("board_comment", { key: "BOARD-1", body: "Hello", agentModel: "Test" })).isError, false);
    } finally {
      await session.close();
    }
    await runCheckpointCommand({
      cardKey: "BOARD-1", pathOptions,
      draft: { completed: "Work.", checks: [{ result: "skipped", name: "tests" }], remaining: "Rest.", nextAction: "Go on.", code: { availability: "local_edits" } },
    });
    const { card } = await runShowCommand({ cardKey: "BOARD-1", pathOptions });
    const signature = card.comments[0]!.signature;
    assert.match(signature!, /Test/);
    assert.equal(card.comments[0]!.body, "Hello");
    assert.ok(repository.issues[0]!.comments[0]!.body.replaceAll("\u2063", "").startsWith(`${signature}\n\nHello`));
    assert.equal(card.handoff.latest?.author, "octo");
    assert.equal(card.handoff.latest?.createdAt, repository.issues[0]!.comments[1]!.created_at);
  });
});

it("GH-83 to GH-86, GH-90: the token's account owns what it starts, and nobody else's work is touched", async () => {
  await withFakeBoard(async ({ pathOptions, issue }) => {
    const move = (number: number, toStage: "in_progress" | "in_review") => runMoveCommand({ cardKey: `BOARD-${number}`, toStage, pathOptions });
    const card = issue({ labels: ["stage:ready"] });
    await move(1, "in_progress");
    assert.deepEqual(card.assignees, ["octo"]);
    await move(1, "in_review");
    assert.deepEqual(card.assignees, []);

    const taken = issue({ labels: ["stage:ready"], assignees: ["second"] });
    await assert.rejects(() => move(2, "in_progress"), fails("CONFLICT", "second"));
    assert.deepEqual(taken.assignees, ["second"]);

    issue({ labels: ["stage:in_progress"], assignees: ["octo", "second"] });
    await assert.rejects(() => move(3, "in_review"), fails("CONFLICT", "octo, second"));

    const unowned = issue({ labels: ["stage:in_progress"] });
    await move(4, "in_progress");
    assert.deepEqual(unowned.assignees, ["octo"]);
  });
});

it("GH-87: a transfer needs an account GitHub accepts", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const card = issue({ labels: ["stage:in_progress"], assignees: ["octo"] });
    const transfer = (toTarget: string) => runTransferCommand({ cardKey: "BOARD-1", toTarget, isInteractive: true, confirmPrompt: async () => true, pathOptions });
    await assert.rejects(() => transfer("stranger"), fails("NOT_FOUND", "stranger", "owner is unchanged"));
    assert.deepEqual(github.writes(), []);
    await transfer("second");
    assert.deepEqual(card.assignees, ["second"]);
  });
});

it("a transfer of a card with several assignees asks to correct them", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    issue({ labels: ["stage:in_progress"], assignees: ["octo", "second"] });
    await assert.rejects(
      () => runTransferCommand({ cardKey: "BOARD-1", toTarget: "second", isInteractive: true, confirmPrompt: async () => true, pathOptions }),
      fails("CONFLICT", "octo, second", "Correct the assignees on GitHub"),
    );
    assert.deepEqual(github.writes(), []);
  });
});

it("GH-88, GH-89: stale edits are refused and a different result is reported", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const card = issue({ labels: ["stage:ready"] });
    const { version } = (await runShowCommand({ cardKey: "BOARD-1", pathOptions })).card;
    card.updated_at = new Date(Date.parse(card.updated_at) + 2000).toISOString();
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-1", title: "New", expectedVersion: version, pathOptions }), fails("CONFLICT", "Version conflict"));
    github.afterWrite = () => { card.labels = ["stage:in_review"]; };
    await assert.rejects(() => runMoveCommand({ cardKey: "BOARD-1", toStage: "backlog", pathOptions }), fails("CONFLICT", "stage:in_review", "Read the card"));
  });
});

// ---------------------------------------------------------------- limits and failures

it("GH-91, GH-92: a used-up limit is named with its end and not retried", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    issue();
    github.intercept = (method, path) => (method === "POST" || path.includes("/issues?") ? LIMIT : undefined);
    await assert.rejects(() => runListCommand({ pathOptions }), fails("PROVIDER_ERROR", "request limit", new Date(1798000000_000).toISOString()));
    assert.equal(github.matching(/issues\?/).length, 1);
    await assert.rejects(() => runCommentCommand({ cardKey: "BOARD-1", body: "Note", pathOptions }), fails("PROVIDER_ERROR", "request limit"));
    assert.equal(github.writes().length, 1);
  });
});

it("GH-93: a write without an answer is uncertain and sent once", async () => {
  await withFakeBoard(async ({ github, repository, pathOptions }) => {
    github.intercept = (method) => (method === "POST" ? "drop" : undefined);
    await assert.rejects(() => runAddCommand({ title: "Lost", pathOptions }), fails("WRITE_UNCERTAIN"));
    assert.equal(github.writes().length, 1);
    assert.equal(repository.issues.length, 0);
  });
});

it("GH-94: a card created without its parent is named", async () => {
  await withFakeBoard(async ({ github, repository, pathOptions }) => {
    const epic = (await runAddCommand({ title: "Epic", type: "epic", pathOptions })).card;
    github.intercept = (method, path) => (method === "POST" && path.endsWith("/sub_issues") ? { status: 422, body: { message: "Validation Failed" } } : undefined);
    await assert.rejects(() => runAddCommand({ title: "Task", parentKey: epic.key, pathOptions }), fails("PROVIDER_ERROR", "BOARD-2", "parent BOARD-1"));
    assert.equal(repository.issues.length, 2);
  });
});

it("an edit whose parent fails says that the other changes were saved", async () => {
  await withFakeBoard(async ({ github, repository, pathOptions, issue }) => {
    const epic = (await runAddCommand({ title: "Epic", type: "epic", pathOptions })).card;
    issue({ title: "Before" });
    github.intercept = (method, path) => (method === "POST" && path.endsWith("/sub_issues") ? { status: 422, body: { message: "Validation Failed" } } : undefined);
    await assert.rejects(
      () => runEditCommand({ cardKey: "BOARD-2", title: "After", parentKey: epic.key, pathOptions }),
      fails("PROVIDER_ERROR", "other changes to BOARD-2 were saved", "parent was not", "Read the card"),
    );
    assert.equal(repository.issues[1]!.title, "After");
    assert.equal(repository.issues[1]!.parent, null);
  });
});

it("GH-95: a token that cannot write names the missing permission", async () => {
  await withFakeBoard(async ({ github, pathOptions, issue }) => {
    const card = issue({ title: "Before" });
    github.tokens.get("test-token-octo")!.canWrite = false;
    await assert.rejects(() => runEditCommand({ cardKey: "BOARD-1", title: "After", pathOptions }), fails("ACCESS_DENIED", 'Issues permission "Read and write"'));
    assert.equal(card.title, "Before");
  });
});

it("a stalled read ends at its deadline", async () => {
  await withFakeBoard(async ({ github }) => {
    const { GitHubHttp } = await import("../src/providers/github/http.js");
    const { createServer } = await import("node:http");
    const server = createServer(() => undefined);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    process.env["FABER_TEST_GITHUB_URL"] = `http://127.0.0.1:${port}`;
    try {
      const http = new GitHubHttp({ token: "x", timeoutMs: 50, backoffMs: 1 });
      await assert.rejects(() => http.get("/user"), fails("PROVIDER_ERROR"));
      await assert.rejects(() => http.write("POST", "/x", {}), fails("WRITE_UNCERTAIN"));
    } finally {
      process.env["FABER_TEST_GITHUB_URL"] = github.url;
      server.closeAllConnections();
      server.close();
    }
  });
});
