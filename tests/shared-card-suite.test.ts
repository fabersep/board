import * as assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import {
  runAddCommand,
  runCheckpointCommand,
  runCommentCommand,
  runEditCommand,
  runLinkCommand,
  runListCommand,
  runMoveCommand,
  runNeedsCommand,
  runShowCommand,
} from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig, saveBoardConfig } from "../src/config/store.js";
import type { CheckpointDraft } from "../src/domain/checkpoint.js";
import { isBoardError } from "../src/domain/errors.js";
import type { ShowCardResult } from "../src/domain/types.js";
import { createSqliteBoard, createVikunjaBoard, runCli, startRecordingProxy, type BoardUnderTest } from "./helpers/boards.js";
import type { FakeGitHub } from "./helpers/fake-github.js";
import { createFakeGitHubBoard, createLiveGitHubBoard, dropGitHubOwner, liveGitHub, startFakeGitHub } from "./helpers/github.js";
import { McpTestClient } from "./helpers/mcp-client.js";
import { resolveVikunjaArchive, startDisposableVikunja, type DisposableVikunja } from "./helpers/vikunja.js";

/**
 * Shared card suite (FR-08, AC-44): identical daily task, epic, dependency, checkpoint
 * and completion behavior on Local SQLite, a disposable native Vikunja (no Docker) and
 * GitHub Issues (a stand-in, and a real test repository when one is configured).
 */

const archive = resolveVikunjaArchive();

function rejectsWith(code: string, fragment?: string): (err: unknown) => boolean {
  return (err: unknown) =>
    isBoardError(err) && err.code === code && (fragment === undefined || err.message.includes(fragment));
}

function draft(nextAction: string, overrides: Partial<CheckpointDraft> = {}): CheckpointDraft {
  return {
    completed: "Did the work.",
    checks: [{ result: "passed", name: "npm test" }, { result: "skipped", name: "e2e" }],
    remaining: "Polish.",
    nextAction,
    code: { availability: "local_commit", branch: "feat/x", revision: "abc1234" },
    ...overrides,
  };
}

/** Leaves an in-progress card with no owner, as a tool that never assigns does. */
type DropOwner = (board: BoardUnderTest, key: string, profile?: string) => Promise<void>;

const dropSqliteOwner: DropOwner = async (board, key, profile) => {
  const config = await loadBoardConfig(resolveBoardPaths({ env: board.home.env }).configFile);
  const db = new DatabaseSync(config!.profiles[profile ?? config!.activeProfile]!.databasePath!);
  try {
    db.prepare("UPDATE cards SET assignee = NULL WHERE key = ?").run(key);
  } finally {
    db.close();
  }
};

/** `customStages` is false for a provider whose stage mapping is fixed, so none can be unmapped. */
function registerSharedScenarios(label: string, create: () => Promise<BoardUnderTest>, dropOwner: DropOwner, customStages = true): void {
  it(`${label}: an unowned in-progress card is refused with the CLI command and MCP call that take it over`, async () => {
    const board = await create();
    try {
      const added = await runCli(["add", "Unowned work", "--json"], board.home);
      assert.equal(added.exitCode, 0, added.stderr);
      const key = (JSON.parse(added.stdout) as { card: { key: string } }).card.key;
      assert.equal((await runCli(["move", key, "in_progress"], board.home)).exitCode, 0);
      await dropOwner(board, key);

      // The card's profile is not the active one, so the printed command has to name it.
      const { configFile } = resolveBoardPaths({ env: board.home.env });
      const config = (await loadBoardConfig(configFile))!;
      const profile = config.activeProfile;
      await saveBoardConfig(configFile, {
        ...config,
        activeProfile: "other",
        profiles: {
          ...config.profiles,
          other: {
            ...config.profiles[profile]!, name: "other", provider: "sqlite", projectKey: "OTHER", identity: "someone-else",
            access: "write", databasePath: `${configFile}.other.db`,
          },
        },
      });

      const refused = await runCli(["comment", key, "Progress note", "--profile", profile], board.home);
      assert.equal(refused.exitCode, 1);
      const command = /"faber-board (move [^"]+)"/.exec(refused.stderr)?.[1];
      assert.equal(command, `move ${key} in_progress --profile ${profile}`, refused.stderr);
      const taken = await runCli(command.split(" "), board.home);
      assert.equal(taken.exitCode, 0, taken.stderr);
      await dropOwner(board, key, profile);

      const client = await McpTestClient.start(["--profile", profile, "--access", "write"], board.home.env);
      try {
        const viaMcp = await client.call("board_comment", { key, body: "Progress note", agentModel: "Test" });
        assert.equal(viaMcp.isError, true);
        const message = (viaMcp.structuredContent as { error: { message: string } }).error.message;
        assert.ok(message.includes(`board_move with key "${key}" and stage "in_progress"`), message);

        // The named call works and the refused write can be retried.
        assert.equal((await client.call("board_move", { key, stage: "in_progress" })).isError, false);
        assert.equal((await client.call("board_comment", { key, body: "Progress note", agentModel: "Test" })).isError, false);
      } finally {
        await client.close();
      }
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: daily task round trip across fresh CLI processes`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    try {
      const added = await runCli(
        ["add", "Daily task", "--description", "Plain notes.", "--priority", "2", "--label", "backend",
          "--due-date", "2027-01-15", "--model", "model-a", "--effort", "medium", "--json"],
        board.home,
      );
      assert.equal(added.exitCode, 0, added.stderr);
      const { key, updatedAt } = (JSON.parse(added.stdout) as { card: { key: string; updatedAt: string } }).card;

      const shown = JSON.parse((await runCli(["show", key, "--json"], board.home)).stdout) as ShowCardResult;
      assert.equal(shown.card.stage, "backlog");
      assert.equal(shown.card.priority, 2);
      assert.deepEqual(shown.card.labels, ["backend"]);
      assert.equal(shown.card.dueDate, "2027-01-15");
      assert.equal(shown.card.modelHint, "model-a");
      assert.equal(shown.card.effortHint, "medium");
      assert.equal(shown.card.description, "Plain notes.");

      // AC-53 / AC-05: clear effort; model and other fields stay.
      const edited = await runCli(["edit", key, "--title", "Daily task v2", "--add-label", "api", "--clear-effort"], board.home);
      assert.equal(edited.exitCode, 0, edited.stderr);
      await runCommentCommand({ cardKey: key, body: "Looks good.", pathOptions: env });
      await runLinkCommand({ cardKey: key, kind: "pr", url: "https://example.com/pr/1", pathOptions: env });

      const started = await runMoveCommand({ cardKey: key, toStage: "in_progress", pathOptions: env });
      assert.equal(started.card.assignee, board.identity);
      const done = await runMoveCommand({ cardKey: key, toStage: "done", pathOptions: env });
      assert.equal(done.card.stage, "done");
      assert.equal(done.card.assignee, null, "leaving progress releases this identity's ownership");

      await board.settleLists?.();
      const listed = await runListCommand({ stage: "done", label: "api", updatedSince: updatedAt, pathOptions: env });
      assert.deepEqual(listed.cards.map((c) => c.key), [key]);

      const reopened = await runCli(["show", key, "--json"], board.home);
      const final = JSON.parse(reopened.stdout) as ShowCardResult;
      assert.equal(final.card.title, "Daily task v2");
      assert.deepEqual(final.card.labels, ["api", "backend"]);
      assert.equal(final.card.modelHint, "model-a");
      assert.equal(final.card.effortHint, null);
      assert.equal(final.card.comments.length, 1);
      assert.equal(final.card.links[0]?.url, "https://example.com/pr/1");
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: AC-01, AC-266–AC-268, AC-270, AC-271, AC-275 lists short rows and shows the full card`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    try {
      const epic = (await runAddCommand({ title: "Plan", type: "epic", pathOptions: env })).card;
      const blocker = (await runAddCommand({ title: "First", pathOptions: env })).card;
      const added = (await runAddCommand({
        title: "Full", description: "Line one.\nLine two.", labels: ["api", "cli"], priority: 2, parentKey: epic.key,
        startDate: "2027-01-01", dueDate: "2027-01-15", modelHint: "model-a", pathOptions: env,
      })).card;
      await runMoveCommand({ cardKey: added.key, toStage: "in_progress", pathOptions: env });
      await runNeedsCommand({ cardKey: added.key, dependsOnKey: blocker.key, action: "add", pathOptions: env });

      await board.settleLists?.();
      const viaCli = (await runCli(["list", "--json"], board.home)).stdout;
      assert.equal(viaCli.trimEnd().split("\n").length, 1, "the JSON list is one line");
      const { cards } = JSON.parse(viaCli) as { cards: { key: string; updatedAt: string }[] };
      const row = (key: string) => cards.find((card) => card.key === key);

      const full = (await runShowCommand({ cardKey: added.key, pathOptions: env })).card;
      assert.deepEqual(row(added.key), {
        key: added.key, title: "Full", type: "task", stage: "in_progress", priority: 2, assignee: board.identity,
        labels: ["api", "cli"], parentKey: epic.key, dependencies: [blocker.key],
        startDate: "2027-01-01", dueDate: "2027-01-15", updatedAt: full.updatedAt,
      });
      const plan = (await runShowCommand({ cardKey: epic.key, pathOptions: env })).card;
      assert.deepEqual(row(epic.key), {
        key: epic.key, title: "Plan", type: "epic", stage: "backlog", priority: 3, updatedAt: plan.updatedAt,
      });

      const client = await McpTestClient.start(["--access", "read"], board.home.env);
      try {
        const listed = await client.call("board_list");
        const listText = listed.content[0]!.text;
        assert.ok(!listText.includes("\n"), "the MCP list text is one line");
        assert.deepEqual((JSON.parse(listText) as { cards: unknown }).cards, cards);
        assert.deepEqual(listed.structuredContent["cards"], cards);

        const shown = await client.call("board_show", { key: added.key });
        const showText = shown.content[0]!.text;
        assert.ok(!showText.includes("\n"), "the MCP card text is one line");
        assert.deepEqual(JSON.parse(showText), shown.structuredContent);
        assert.equal((shown.structuredContent as unknown as ShowCardResult).card.description, "Line one.\nLine two.");
      } finally {
        await client.close();
      }
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: AC-03 rejects an unmapped destination without changing the card`, { skip: customStages ? false : "fixed stages" }, async () => {
    const board = await create();
    const env = { env: board.home.env };
    try {
      const card = await runAddCommand({ title: "Stay put", pathOptions: env });
      await assert.rejects(
        () => runMoveCommand({ cardKey: card.card.key, toStage: "waiting_release", pathOptions: env }),
        (err: unknown) =>
          rejectsWith("INVALID_ARGUMENT", "waiting_release")(err) && /Configured stages: .*backlog/.test((err as Error).message),
      );
      const shown = await runShowCommand({ cardKey: card.card.key, pathOptions: env });
      assert.equal(shown.card.stage, "backlog");
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: epics show the parent plan and count progress`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    try {
      const epic = await runAddCommand({ title: "Epic", type: "epic", description: "Objective: ship.", pathOptions: env });
      await runLinkCommand({ cardKey: epic.card.key, kind: "spec", url: "https://example.com/spec", pathOptions: env });
      const done = await runAddCommand({ title: "Done child", parentKey: epic.card.key, pathOptions: env });
      const cancelled = await runAddCommand({ title: "Cancelled child", parentKey: epic.card.key, pathOptions: env });
      const open = await runAddCommand({ title: "Open child", parentKey: epic.card.key, pathOptions: env });
      await runMoveCommand({ cardKey: done.card.key, toStage: "done", pathOptions: env });
      await runMoveCommand({ cardKey: cancelled.card.key, toStage: "cancelled", pathOptions: env });

      const epicShown = await runShowCommand({ cardKey: epic.card.key, pathOptions: env });
      assert.equal(epicShown.card.type, "epic");
      assert.equal(epicShown.card.epicProgress?.summary, "1 of 2 completed with 1 cancellation");
      assert.equal(epicShown.card.stage, "backlog");

      const child = await runShowCommand({ cardKey: open.card.key, pathOptions: env });
      assert.equal(child.card.parentKey, epic.card.key);
      assert.ok(child.card.parentPlan !== null && child.card.parentPlan.status === "available");
      assert.equal(child.card.parentPlan.plan.plan, "Objective: ship.");
      assert.equal(child.card.parentPlan.plan.references[0]?.kind, "spec");
      assert.deepEqual(child.card.dependencies, []);
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: AC-276–AC-280, AC-290, AC-291, AC-302, AC-304, AC-305, AC-310, AC-311, AC-313 any card can be a parent at any depth`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    const add = async (title: string, more: { type?: "epic"; parentKey?: string; description?: string } = {}) =>
      (await runAddCommand({ title, ...more, pathOptions: env })).card.key;
    const show = async (cardKey: string) => (await runShowCommand({ cardKey, pathOptions: env })).card;
    const cli = async (...args: string[]) => {
      const result = await runCli(args, board.home);
      assert.equal(result.exitCode, 0, result.stderr);
      return result.stdout;
    };
    try {
      const top = await add("Top", { description: "Text of the top card." });
      const middle = await add("Middle", { description: "Text of the middle card." });
      assert.equal((await show(top)).epicProgress, null, "AC-290");

      await cli("edit", middle, "--parent", top);
      assert.ok((await cli("show", middle)).includes(`guidance from ${top}`), "AC-276");
      const low = await add("Low", { parentKey: middle });
      assert.equal((await show(low)).parentKey, middle, "AC-277");
      const under = await add("Under");
      await cli("edit", under, "--parent", middle);
      assert.equal((await show(under)).parentKey, middle, "AC-279");
      await cli("edit", under, "--clear-parent");
      const epic = await add("Plan", { type: "epic" });
      await cli("edit", epic, "--parent", low);
      assert.equal((await show(epic)).parentKey, low, "AC-280");
      assert.deepEqual([...(await show(middle)).dependencies, ...(await show(top)).dependencies], [], "AC-302");

      const text = await cli("show", low);
      assert.match(text, /Text of the middle card\./, "AC-291");
      assert.doesNotMatch(text, /Text of the top card\./, "AC-291");
      assert.match(text, /Progress of child cards: 0 of 1 completed/, "AC-313");
      assert.doesNotMatch(text.replaceAll(epic, ""), /epic/i, "AC-313");

      const fields = (card: Record<string, any>) => [card.parentPlan.status, Object.keys(card.parentPlan.plan).sort(), Object.keys(card.epicProgress).sort()];
      const expected = ["available", ["key", "plan", "references", "stage", "title", "updatedAt"], ["cancelled", "children", "completed", "listComplete", "nonCancelled", "summary"]];
      assert.deepEqual(fields(JSON.parse(await cli("show", low, "--json")).card), expected, "AC-310");

      const mcp = await McpTestClient.start(["--access", "write"], board.home.env);
      try {
        const loose = await add("Loose");
        const edited = await mcp.call("board_edit", { key: loose, parent: top });
        assert.notEqual(edited.isError, true, edited.content[0]?.text);
        assert.equal(((await mcp.call("board_show", { key: loose })).structuredContent["card"] as { parentKey: string }).parentKey, top, "AC-278");
        assert.deepEqual(fields((await mcp.call("board_show", { key: low })).structuredContent["card"] as Record<string, any>), expected, "AC-311");

        await cli("edit", loose, "--parent", low);
        assert.equal((await show(loose)).parentKey, low, "AC-304");
        assert.deepEqual((await show(top)).epicProgress?.children.map((child) => child.key), [middle], "AC-304");
        await cli("edit", loose, "--clear-parent");
        assert.equal((await show(loose)).parentKey, null, "AC-305");
      } finally {
        await mcp.close();
      }
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: AC-281–AC-284, AC-288, AC-289, AC-303, AC-308 refuses cycles and counts direct children only`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    const add = async (title: string, parentKey?: string, type?: "epic") =>
      (await runAddCommand({ title, ...(parentKey ? { parentKey } : {}), ...(type ? { type } : {}), pathOptions: env })).card.key;
    const show = async (cardKey: string) => (await runShowCommand({ cardKey, pathOptions: env })).card;
    const setParent = (cardKey: string, parentKey: string) => runEditCommand({ cardKey, parentKey, pathOptions: env });
    const move = (cardKey: string, toStage: "done" | "in_progress") => runMoveCommand({ cardKey, toStage, pathOptions: env });
    const names = (...keys: string[]) => (err: unknown) =>
      isBoardError(err) && err.code === "CONFLICT" && keys.every((key) => err.message.includes(`"${key}"`));
    try {
      const p = await add("P");
      const a = await add("A", p);
      const b = await add("B", a);
      const c = await add("C", b);
      await assert.rejects(() => setParent(p, p), rejectsWith("INVALID_ARGUMENT", "own parent"), "AC-281");
      await assert.rejects(() => setParent(a, b), names(a, b), "AC-282");
      await assert.rejects(() => setParent(a, c), names(a, c), "AC-283");
      assert.equal((await show(a)).parentKey, p, "AC-284");

      const d = await add("D", b);
      await move(c, "done");
      assert.equal((await show(b)).epicProgress?.summary, "1 of 2 completed", "AC-288");
      await move(d, "done");
      assert.equal((await show(a)).epicProgress?.summary, "0 of 1 completed", "AC-289");

      await move(a, "in_progress");
      await move(b, "done");
      assert.equal((await show(a)).stage, "in_progress", "AC-303");

      const empty = (await show(await add("Empty plan", undefined, "epic"))).epicProgress;
      assert.deepEqual(empty, { children: [], completed: 0, nonCancelled: 0, cancelled: 0, listComplete: true, summary: null }, "AC-308");
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: PIN-33–PIN-37, PIN-61, PIN-62 done needs every dependency done, from any stage and without pins`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    const add = async (title: string) => (await runAddCommand({ title, pathOptions: env })).card.key;
    const move = (cardKey: string, toStage: "in_review" | "in_progress" | "done" | "cancelled" | "backlog") => runMoveCommand({ cardKey, toStage, pathOptions: env });
    const needs = (cardKey: string, dependsOnKey: string, action: "add" | "remove" = "add") => runNeedsCommand({ cardKey, dependsOnKey, action, pathOptions: env });
    const stage = async (cardKey: string) => (await runShowCommand({ cardKey, pathOptions: env })).card.stage;
    try {
      const blocker = await add("Blocker");
      const card = await add("Card");
      await needs(card, blocker);

      // No instruction file exists in this home, so every pin is off (PIN-35).
      const viaCli = await runCli(["move", card, "done"], board.home);
      assert.equal(viaCli.exitCode, 1);
      assert.ok(viaCli.stderr.includes(blocker) && viaCli.stderr.includes("--remove"), viaCli.stderr);
      assert.equal(await stage(card), "backlog");

      await move(card, "in_review");
      const client = await McpTestClient.start(["--access", "write"], board.home.env);
      try {
        const refused = await client.call("board_move", { key: card, stage: "done" });
        assert.equal(refused.isError, true);
        assert.ok(refused.content[0]!.text.includes(blocker));
      } finally {
        await client.close();
      }
      assert.equal(await stage(card), "in_review");

      await move(blocker, "cancelled");
      await assert.rejects(() => move(card, "done"), rejectsWith("CONFLICT", "remove a dependency that no longer applies"));

      await move(blocker, "done");
      assert.equal((await move(card, "done")).card.stage, "done");
      await move(blocker, "in_progress");
      assert.equal(await stage(card), "done");

      const late = await add("Late blocker");
      await assert.rejects(() => needs(card, late), rejectsWith("CONFLICT", late));
      assert.deepEqual((await runShowCommand({ cardKey: card, pathOptions: env })).card.dependencies, [blocker]);
      assert.equal((await needs(card, blocker)).changed, false, "repeating an existing dependency changes nothing");
      assert.equal((await needs(card, blocker, "remove")).changed, true);
      await move(late, "done");
      assert.equal((await needs(card, late)).changed, true);
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: dependencies are idempotent, reject cycles, keep cancellation blocking and clear on done`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    try {
      const a = await runAddCommand({ title: "A", pathOptions: env });
      const b = await runAddCommand({ title: "B", pathOptions: env });
      const c = await runAddCommand({ title: "C", pathOptions: env });

      const first = await runNeedsCommand({ cardKey: a.card.key, dependsOnKey: b.card.key, action: "add", pathOptions: env });
      assert.equal(first.changed, true);
      const repeat = await runNeedsCommand({ cardKey: a.card.key, dependsOnKey: b.card.key, action: "add", pathOptions: env });
      assert.equal(repeat.changed, false);
      assert.deepEqual(repeat.card.dependencies, [b.card.key]);

      await runNeedsCommand({ cardKey: b.card.key, dependsOnKey: c.card.key, action: "add", pathOptions: env });
      await assert.rejects(
        () => runNeedsCommand({ cardKey: c.card.key, dependsOnKey: a.card.key, action: "add", pathOptions: env }),
        rejectsWith("CONFLICT", "cycle"),
      );

      // AC-04: a cancelled prerequisite keeps the dependent blocked.
      await runMoveCommand({ cardKey: c.card.key, toStage: "cancelled", pathOptions: env });
      await assert.rejects(
        () => runMoveCommand({ cardKey: b.card.key, toStage: "in_progress", pathOptions: env }),
        rejectsWith("CONFLICT", c.card.key),
      );
      // AC-82
      const removed = await runNeedsCommand({ cardKey: b.card.key, dependsOnKey: c.card.key, action: "remove", pathOptions: env });
      assert.equal(removed.changed, true);
      assert.deepEqual(removed.card.dependencies, []);
      await runMoveCommand({ cardKey: b.card.key, toStage: "done", pathOptions: env });
      const startedA = await runMoveCommand({ cardKey: a.card.key, toStage: "in_progress", pathOptions: env });
      assert.equal(startedA.card.stage, "in_progress");
    } finally {
      await board.cleanup();
    }
  });

  it(`AC-138: ${label} refuses direct starts and checkpoints survive look-alike comments, reject markers and leave the stage alone`, async () => {
    const board = await create();
    const env = { env: board.home.env };
    try {
      const direct = await runCli(["add", "Unowned", "--stage", "in_progress", "--json"], board.home);
      assert.equal(direct.exitCode, 1, direct.stdout);
      assert.match(direct.stderr, /Create the card outside In Progress/);
      const card = await runAddCommand({ title: "Handoff", pathOptions: env });
      await runMoveCommand({ cardKey: card.card.key, toStage: "in_progress", pathOptions: env });
      await runCheckpointCommand({ cardKey: card.card.key, draft: draft("First."), pathOptions: env });
      const second = await runCli(
        ["comment", card.card.key, "--checkpoint", "--done", "More work", "--check", "passed:npm test",
          "--remaining", "Docs", "--next", "Second.", "--code", "local_edits", "--phase", "testing", "--json"],
        board.home,
      );
      assert.equal(second.exitCode, 0, second.stderr);
      await runCommentCommand({ cardKey: card.card.key, body: "Checkpoint: next action is merge.", pathOptions: env });
      await assert.rejects(
        () => runCommentCommand({ cardKey: card.card.key, body: "faber-board:checkpoint {}", pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "reserved"),
      );

      const shown = JSON.parse((await runCli(["show", card.card.key, "--json"], board.home)).stdout) as ShowCardResult;
      assert.equal(shown.card.handoff.latest?.nextAction, "Second.");
      assert.equal(shown.card.handoff.latest?.code.availability, "local_edits");
      assert.equal(shown.card.handoff.latest?.author, board.identity);
      assert.equal(shown.card.handoff.history.length, 2);
      assert.equal(shown.card.stage, "in_progress");
      assert.equal(shown.card.assignee, board.identity);
    } finally {
      await board.cleanup();
    }
  });

  it(`${label}: a read-only startup profile cannot write`, async () => {
    const board = await create();
    try {
      const res = await runCli(["add", "Denied", "--access", "read"], board.home);
      assert.equal(res.exitCode, 1);
      assert.match(res.stderr, /ACCESS_DENIED/);
    } finally {
      await board.cleanup();
    }
  });
}

describe("Shared card suite — Local SQLite (AC-44)", () => {
  registerSharedScenarios("sqlite", createSqliteBoard, dropSqliteOwner);
});

describe(
  "Shared card suite — disposable Vikunja v2.9.1, native executable (AC-44)",
  { skip: archive === null ? "pinned Vikunja archive not found (set FABER_BOARD_VIKUNJA_ARCHIVE)" : false },
  () => {
    let vikunja: DisposableVikunja | null = null;
    before(async () => {
      if (archive !== null) vikunja = await startDisposableVikunja(archive);
    });
    after(async () => {
      if (vikunja !== null) await vikunja.stop();
    });
    registerSharedScenarios("vikunja", async () => {
      assert.ok(vikunja !== null);
      return createVikunjaBoard(vikunja);
    }, async (_board, key) => {
      assert.ok(vikunja !== null);
      const task = `/tasks/${key.slice(key.lastIndexOf("-") + 1)}`;
      const { assignees } = (await vikunja.api("GET", task, undefined, vikunja.adminToken)).json as { assignees: { id: number }[] };
      for (const { id } of assignees) {
        assert.equal((await vikunja.api("DELETE", `${task}/assignees/${id}`, undefined, vikunja.adminToken)).status, 200);
      }
    });

    it("vikunja: PIN-63 a dependency added on the Vikunja page during the write is reported", async () => {
      assert.ok(vikunja !== null);
      const server = vikunja;
      let race: (() => Promise<void>) | null = null;
      const proxy = await startRecordingProxy(server.baseUrl, {
        onRequest: async (method, path) => {
          if (race === null || method !== "POST" || !/\/buckets\/\d+\/tasks$/.test(path)) return;
          const add = race;
          race = null;
          await add();
        },
      });
      const board = await createVikunjaBoard({ ...server, baseUrl: proxy.url });
      const env = { env: board.home.env };
      try {
        const blocker = (await runAddCommand({ title: "Open", pathOptions: env })).card.key;
        const card = (await runAddCommand({ title: "Closing", pathOptions: env })).card.key;
        const id = (key: string) => Number(key.slice(key.lastIndexOf("-") + 1));
        race = async () => {
          const added = await server.api("PUT", `/tasks/${id(card)}/relations`, { other_task_id: id(blocker), relation_kind: "blocked" }, server.adminToken);
          assert.equal(added.status, 201, JSON.stringify(added.json));
        };
        const moved = await runMoveCommand({ cardKey: card, toStage: "done", pathOptions: env });
        const warning = moved.warnings.find((entry) => entry.code === "DEPENDENCY_CONFLICT");
        assert.ok(warning?.message.includes(blocker), JSON.stringify(moved.warnings));
      } finally {
        await board.cleanup();
        await proxy.close();
      }
    });
  },
);

describe("Shared card suite — GitHub Issues stand-in (GH-100)", () => {
  let github: FakeGitHub;
  before(async () => {
    github = await startFakeGitHub();
  });
  after(() => github.stop());
  registerSharedScenarios("github", () => createFakeGitHubBoard(github), async (_board, key) => {
    github.repositories.at(-1)!.issues[Number(key.slice(key.lastIndexOf("-") + 1)) - 1]!.assignees = [];
  }, false);
});

const live = liveGitHub();
describe(
  "Shared card suite — real private GitHub repository (GH-100)",
  { skip: live === null ? "set FABER_BOARD_GITHUB_TEST_TOKEN and FABER_BOARD_GITHUB_TEST_REPO" : false },
  () => {
    registerSharedScenarios(
      "github live",
      () => createLiveGitHubBoard(live!),
      (_board, key) => dropGitHubOwner(live!.token, live!.repository, key),
      false,
    );
  },
);
