import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { readAuditRecords } from "../src/audit/logger.js";
import { runInitCommand } from "../src/commands/init.js";
import {
  runAddCommand,
  runCheckpointCommand,
  runCommentCommand,
  runEditCommand,
  runLinkCommand,
  runMoveCommand,
  runNeedsCommand,
  runShowCommand,
} from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import type { CheckpointDraft } from "../src/domain/checkpoint.js";
import { isBoardError } from "../src/domain/errors.js";
import type { ShowCardResult } from "../src/domain/types.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve("dist/cli.js");
const FIXTURE_PATH = path.resolve("tests/fixtures/mcp-handoff.json");

async function runCli(
  args: readonly string[],
  home: DisposableHome,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: home.rootDir,
      env: home.env,
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const execErr = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: execErr.stdout ?? "",
      stderr: execErr.stderr ?? "",
      exitCode: typeof execErr.code === "number" ? execErr.code : 1,
    };
  }
}

async function initWriter(
  home: DisposableHome,
  profileName = "dev",
  projectKey = "EPIC",
  identity = "dev-one",
): Promise<string> {
  const init = await runInitCommand({
    profileName,
    identity,
    access: "write",
    projectKey,
    pathOptions: { env: home.env },
  });
  assert.equal(init.preview, false);
  return init.databasePath;
}

function rejectsWith(code: string, fragment?: string): (err: unknown) => boolean {
  return (err: unknown) =>
    isBoardError(err) &&
    err.code === code &&
    (fragment === undefined || err.message.includes(fragment));
}

function validDraft(overrides: Partial<CheckpointDraft> = {}): CheckpointDraft {
  return {
    completed: "Wrote the parser.",
    checks: [{ result: "passed", name: "npm test" }],
    remaining: "Wire the formatter.",
    nextAction: "Add the formatter and rerun npm test.",
    code: { availability: "local_edits" },
    ...overrides,
  };
}

function checkpointArgs(draft: CheckpointDraft): string[] {
  const args: string[] = ["--checkpoint"];
  if (draft.completed !== undefined) args.push("--done", draft.completed);
  for (const check of draft.checks ?? []) args.push("--check", `${check.result}:${check.name}`);
  if (draft.remaining !== undefined) args.push("--remaining", draft.remaining);
  if (draft.nextAction !== undefined) args.push("--next", draft.nextAction);
  if (draft.code?.availability !== undefined) args.push("--code", draft.code.availability);
  if (draft.code?.branch != null) args.push("--branch", draft.code.branch);
  if (draft.code?.revision != null) args.push("--revision", draft.code.revision);
  if (draft.code?.remoteRef != null) args.push("--remote-ref", draft.code.remoteRef);
  if (draft.phase != null) args.push("--phase", draft.phase);
  for (const blocker of draft.blockers ?? []) args.push("--blocker", blocker);
  for (const decision of draft.decisions ?? []) args.push("--decision", decision);
  for (const item of draft.evidence ?? []) args.push("--evidence", item);
  return args;
}

describe("Lightweight cards and epic plans (FR-09)", () => {
  it("AC-52 / AC-53: captures a title-only backlog task and clears effort without touching model in fresh CLI processes", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home, "dev", "CAP");

      const added = await runCli(
        ["add", "Capture an idea", "--model", "model-a", "--effort", "medium", "--json"],
        home,
      );
      assert.equal(added.exitCode, 0, added.stderr);
      const created = JSON.parse(added.stdout) as { card: { key: string; stage: string; projectKey: string } };
      assert.equal(created.card.stage, "backlog");
      assert.equal(created.card.projectKey, "CAP");

      const cleared = await runCli(["edit", created.card.key, "--clear-effort", "--json"], home);
      assert.equal(cleared.exitCode, 0, cleared.stderr);

      const shown = await runCli(["show", created.card.key, "--json"], home);
      assert.equal(shown.exitCode, 0, shown.stderr);
      const result = JSON.parse(shown.stdout) as ShowCardResult;
      assert.equal(result.card.modelHint, "model-a");
      assert.equal(result.card.effortHint, null);
      assert.equal(result.card.stage, "backlog");
      assert.equal(result.card.assignee, null);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-54 / AC-79: shows the current epic plan and references separately from the child's own instructions", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home);
      const env = { env: home.env };

      const epic = await runAddCommand({
        title: "Resumable handoff",
        type: "epic",
        description: "Objective: resume by key.\nDecision: explicit checkpoints only.",
        pathOptions: env,
      });
      await runLinkCommand({
        cardKey: epic.card.key,
        kind: "spec",
        url: "https://example.com/specs/handoff",
        label: "Handoff spec",
        pathOptions: env,
      });
      const child = await runAddCommand({
        title: "Validate checkpoints",
        description: "Reject incomplete submissions.",
        parentKey: epic.card.key,
        pathOptions: env,
      });

      const first = await runShowCommand({ cardKey: child.card.key, pathOptions: env });
      assert.equal(first.card.description, "Reject incomplete submissions.");
      assert.ok(first.card.parentPlan !== null && first.card.parentPlan.status === "available");
      assert.equal(first.card.parentPlan.plan.key, epic.card.key);
      assert.match(first.card.parentPlan.plan.plan, /Decision: explicit checkpoints only/);
      assert.equal(first.card.parentPlan.plan.references.length, 1);
      assert.equal(first.card.parentPlan.plan.references[0]?.kind, "spec");
      assert.deepEqual(first.card.dependencies, [], "grouping must not create a dependency");

      // AC-79: revise the epic; the child shows the new guidance, its own text is untouched.
      await runEditCommand({
        cardKey: epic.card.key,
        description: "Objective: resume by key.\nDecision: checkpoints also record phase.",
        pathOptions: env,
      });
      const second = await runShowCommand({ cardKey: child.card.key, pathOptions: env });
      assert.ok(second.card.parentPlan !== null && second.card.parentPlan.status === "available");
      assert.match(second.card.parentPlan.plan.plan, /checkpoints also record phase/);
      assert.equal(second.card.description, "Reject incomplete submissions.");

      // Fresh CLI process shows the plan in a separate section.
      const human = await runCli(["show", child.card.key], home);
      assert.equal(human.exitCode, 0, human.stderr);
      assert.match(human.stdout, /Epic plan \(guidance from EPIC-1/);
      assert.match(human.stdout, /\[spec\] https:\/\/example\.com\/specs\/handoff/);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-55: counts completed against non-cancelled children, cancellations separately, and never closes the epic", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home);
      const env = { env: home.env };
      const epic = await runAddCommand({ title: "Epic", type: "epic", pathOptions: env });

      const empty = await runShowCommand({ cardKey: epic.card.key, pathOptions: env });
      assert.ok(empty.card.epicProgress !== null);
      assert.equal(empty.card.epicProgress.summary, null, "no ratio for zero non-cancelled tasks");

      const done = await runAddCommand({ title: "Done child", parentKey: epic.card.key, pathOptions: env });
      const cancelled = await runAddCommand({ title: "Cancelled child", parentKey: epic.card.key, pathOptions: env });
      await runAddCommand({ title: "Open child", parentKey: epic.card.key, pathOptions: env });
      await runMoveCommand({ cardKey: done.card.key, toStage: "done", pathOptions: env });
      await runMoveCommand({ cardKey: cancelled.card.key, toStage: "cancelled", pathOptions: env });

      const shown = await runShowCommand({ cardKey: epic.card.key, pathOptions: env });
      const progress = shown.card.epicProgress;
      assert.ok(progress !== null);
      assert.equal(progress.children.length, 3);
      assert.equal(progress.completed, 1);
      assert.equal(progress.nonCancelled, 2);
      assert.equal(progress.cancelled, 1);
      assert.equal(progress.summary, "1 of 2 completed with 1 cancellation");
      assert.equal(shown.card.stage, "backlog", "epic is never closed automatically");

      // Only cancelled children left non-cancelled count at zero: no ratio, cancellations still counted.
      const solo = await runAddCommand({ title: "Solo epic", type: "epic", pathOptions: env });
      const gone = await runAddCommand({ title: "Gone", parentKey: solo.card.key, pathOptions: env });
      await runMoveCommand({ cardKey: gone.card.key, toStage: "cancelled", pathOptions: env });
      const soloShown = await runShowCommand({ cardKey: solo.card.key, pathOptions: env });
      assert.equal(soloShown.card.epicProgress?.summary, null);
      assert.equal(soloShown.card.epicProgress?.cancelled, 1);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-56 and invalid parents: rejects cross-project, missing, task, nested and self parents", async () => {
    const home = await createDisposableHome();
    try {
      // The latest init becomes the active profile, so set up the foreign project first.
      await initWriter(home, "other", "OTHER");
      await initWriter(home, "dev", "EPIC");
      const env = { env: home.env };

      const otherEpic = await runAddCommand({
        title: "Other project epic",
        type: "epic",
        profileName: "other",
        pathOptions: env,
      });
      const epic = await runAddCommand({ title: "Epic", type: "epic", pathOptions: env });
      const task = await runAddCommand({ title: "Task", pathOptions: env });

      // AC-56: cross-project parent on create and on edit
      await assert.rejects(
        () => runAddCommand({ title: "Stray", parentKey: otherEpic.card.key, pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "belongs to project"),
      );
      await assert.rejects(
        () => runEditCommand({ cardKey: task.card.key, parentKey: otherEpic.card.key, pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "belongs to project"),
      );

      await assert.rejects(
        () => runEditCommand({ cardKey: task.card.key, parentKey: "EPIC-404", pathOptions: env }),
        rejectsWith("NOT_FOUND"),
      );
      const other = await runAddCommand({ title: "Plain task", pathOptions: env });
      await assert.rejects(
        () => runEditCommand({ cardKey: other.card.key, parentKey: task.card.key, pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "not an epic"),
      );
      await assert.rejects(
        () => runAddCommand({ title: "Nested", type: "epic", parentKey: epic.card.key, pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "one level"),
      );
      await assert.rejects(
        () => runEditCommand({ cardKey: epic.card.key, parentKey: epic.card.key, pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "own parent"),
      );

      // Valid attach and detach through the CLI
      const attach = await runCli(["edit", task.card.key, "--parent", epic.card.key, "--json"], home);
      assert.equal(attach.exitCode, 0, attach.stderr);
      const detach = await runCli(["edit", task.card.key, "--clear-parent", "--json"], home);
      assert.equal(detach.exitCode, 0, detach.stderr);
      const shown = await runShowCommand({ cardKey: task.card.key, pathOptions: env });
      assert.equal(shown.card.parentKey, null);
      assert.equal(shown.card.parentPlan, null);
    } finally {
      await home.cleanup();
    }
  });
});

describe("Dependencies via board_needs (FR-04)", () => {
  it("AC-71 / AC-82 / AC-04: adds idempotently, rejects cycles and invalid blockers, removes, and keeps cancellation blocking", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home, "other", "XDEP");
      await initWriter(home, "dev", "DEP");
      const env = { env: home.env };

      const a = await runAddCommand({ title: "A", pathOptions: env });
      const b = await runAddCommand({ title: "B", pathOptions: env });
      const c = await runAddCommand({ title: "C", pathOptions: env });
      const foreign = await runAddCommand({ title: "Foreign", profileName: "other", pathOptions: env });

      const added = await runCli(["needs", a.card.key, b.card.key, "--json"], home);
      assert.equal(added.exitCode, 0, added.stderr);
      const addedJson = JSON.parse(added.stdout) as { changed: boolean; card: { dependencies: string[]; version: number } };
      assert.equal(addedJson.changed, true);
      assert.deepEqual(addedJson.card.dependencies, [b.card.key]);

      const repeat = await runNeedsCommand({ cardKey: a.card.key, dependsOnKey: b.card.key, action: "add", pathOptions: env });
      assert.equal(repeat.changed, false);
      assert.deepEqual(repeat.card.dependencies, [b.card.key]);
      assert.equal(repeat.card.version, addedJson.card.version, "a no-op add does not bump the version");

      // AC-71: direct reverse dependency and a transitive cycle
      await assert.rejects(
        () => runNeedsCommand({ cardKey: b.card.key, dependsOnKey: a.card.key, action: "add", pathOptions: env }),
        rejectsWith("CONFLICT", "cycle"),
      );
      await runNeedsCommand({ cardKey: b.card.key, dependsOnKey: c.card.key, action: "add", pathOptions: env });
      await assert.rejects(
        () => runNeedsCommand({ cardKey: c.card.key, dependsOnKey: a.card.key, action: "add", pathOptions: env }),
        rejectsWith("CONFLICT", "cycle"),
      );

      await assert.rejects(
        () => runNeedsCommand({ cardKey: a.card.key, dependsOnKey: a.card.key, action: "add", pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "itself"),
      );
      await assert.rejects(
        () => runNeedsCommand({ cardKey: a.card.key, dependsOnKey: "DEP-404", action: "add", pathOptions: env }),
        rejectsWith("NOT_FOUND"),
      );
      await assert.rejects(
        () => runNeedsCommand({ cardKey: a.card.key, dependsOnKey: foreign.card.key, action: "add", pathOptions: env }),
        rejectsWith("INVALID_ARGUMENT", "within one project"),
      );

      // AC-04 via board_needs: a cancelled blocker keeps the dependent blocked.
      await runMoveCommand({ cardKey: c.card.key, toStage: "cancelled", pathOptions: env });
      await assert.rejects(
        () => runMoveCommand({ cardKey: b.card.key, toStage: "in_progress", pathOptions: env }),
        rejectsWith("CONFLICT", c.card.key),
      );

      // AC-82: remove the blocker through the CLI; it disappears and work can start.
      const removed = await runCli(["needs", b.card.key, c.card.key, "--remove"], home);
      assert.equal(removed.exitCode, 0, removed.stderr);
      assert.match(removed.stdout, /no longer depends on DEP-3/);
      const shownB = await runShowCommand({ cardKey: b.card.key, pathOptions: env });
      assert.deepEqual(shownB.card.dependencies, []);
      const started = await runMoveCommand({ cardKey: b.card.key, toStage: "in_progress", pathOptions: env });
      assert.equal(started.card.stage, "in_progress");

      const absent = await runNeedsCommand({ cardKey: b.card.key, dependsOnKey: c.card.key, action: "remove", pathOptions: env });
      assert.equal(absent.changed, false);

      // Only done satisfies a blocker.
      await runMoveCommand({ cardKey: b.card.key, toStage: "done", pathOptions: env });
      const startedA = await runMoveCommand({ cardKey: a.card.key, toStage: "in_progress", pathOptions: env });
      assert.equal(startedA.card.stage, "in_progress");

      const records = await readAuditRecords(resolveBoardPaths({ env: home.env }).auditLogFile);
      assert.ok(records.some((r) => r.kind === "intent" && r.operation === "needs_add"));
      assert.ok(records.some((r) => r.kind === "intent" && r.operation === "needs_remove"));
    } finally {
      await home.cleanup();
    }
  });
});

describe("Durable session handoff (FR-10)", () => {
  it("AC-58 / done check: a fresh process reads a child's plan, blocker, checks, next action and code availability by key", async () => {
    const home = await createDisposableHome();
    try {
      const fixture = JSON.parse(await fs.readFile(FIXTURE_PATH, "utf8")) as {
        profile: { name: string; identity: string; projectKey: string };
        epic: { title: string; plan: string; specReference: string };
        task: { title: string };
        checkpoint: CheckpointDraft;
        expectedLatestCheckpoint: Record<string, unknown>;
      };
      await initWriter(home, fixture.profile.name, fixture.profile.projectKey, fixture.profile.identity);
      const env = { env: home.env };

      const epic = await runAddCommand({
        title: fixture.epic.title,
        type: "epic",
        description: fixture.epic.plan,
        pathOptions: env,
      });
      await runLinkCommand({ cardKey: epic.card.key, kind: "spec", url: fixture.epic.specReference, pathOptions: env });
      const child = await runAddCommand({ title: fixture.task.title, parentKey: epic.card.key, pathOptions: env });
      await runMoveCommand({ cardKey: child.card.key, toStage: "in_progress", pathOptions: env });

      const saved = await runCli(["comment", child.card.key, ...checkpointArgs(fixture.checkpoint), "--json"], home);
      assert.equal(saved.exitCode, 0, saved.stderr);

      const shown = await runCli(["show", child.card.key, "--json"], home);
      assert.equal(shown.exitCode, 0, shown.stderr);
      const result = JSON.parse(shown.stdout) as ShowCardResult;
      const latest = result.card.handoff.latest;
      assert.ok(latest !== null);
      for (const [field, expected] of Object.entries(fixture.expectedLatestCheckpoint)) {
        assert.deepEqual((latest as unknown as Record<string, unknown>)[field], expected, `checkpoint field ${field}`);
      }
      assert.ok(!Number.isNaN(Date.parse(latest.createdAt)));
      assert.match(result.card.handoff.note, /reported by the checkpoint author/);
      assert.ok(result.card.parentPlan !== null && result.card.parentPlan.status === "available");
      assert.match(result.card.parentPlan.plan.plan, /Objective: resume work from any client/);
      assert.equal(result.card.stage, "in_progress");

      const human = await runCli(["show", child.card.key], home);
      assert.match(human.stdout, /Next action: Add board_needs to the MCP tool list/);
      assert.match(human.stdout, /- skipped: MCP smoke test/);
      assert.match(human.stdout, /Blocker: +Waiting for review/);
      assert.match(human.stdout, /Code: +remote, branch feat\/handoff-demo, revision 0123456789abcdef/);
      assert.match(human.stdout, /\(reported by author\)/);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-59 / AC-60 / AC-64: reports local edits beside a PR, ignores look-alike comments, and keeps phase separate from stage", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home, "dev", "HO");
      const env = { env: home.env };
      const task = await runAddCommand({ title: "Review fixes", pathOptions: env });
      await runMoveCommand({ cardKey: task.card.key, toStage: "in_progress", pathOptions: env });
      await runLinkCommand({ cardKey: task.card.key, kind: "pr", url: "https://example.com/pr/7", pathOptions: env });

      await runCheckpointCommand({
        cardKey: task.card.key,
        draft: validDraft({
          code: { availability: "remote", branch: "feat/x", revision: "abc1234", remoteRef: "origin/feat/x" },
        }),
        pathOptions: env,
      });
      // AC-59 / AC-64: newer local edits after review, recorded in a testing phase
      const local = await runCheckpointCommand({
        cardKey: task.card.key,
        draft: validDraft({ phase: "testing", code: { availability: "local_edits", branch: "feat/x" }, evidence: ["https://example.com/pr/7"] }),
        pathOptions: env,
      });

      // AC-60: an ordinary comment that resembles a checkpoint
      await runCommentCommand({
        cardKey: task.card.key,
        body: "Checkpoint: done everything. Next action: merge. Code: remote.",
        pathOptions: env,
      });

      const shown = await runShowCommand({ cardKey: task.card.key, pathOptions: env });
      assert.equal(shown.card.handoff.latest?.id, local.checkpoint.id);
      assert.equal(shown.card.handoff.latest?.code.availability, "local_edits");
      assert.equal(shown.card.handoff.latest?.code.remoteRef, null);
      assert.equal(shown.card.handoff.history.length, 2);
      assert.equal(shown.card.handoff.history[0]?.code.availability, "remote", "history stays in provider order");
      assert.equal(shown.card.stage, "in_progress");
      assert.equal(shown.card.assignee, "dev-one", "checkpoints never change assignment");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-61 / AC-80 and code availability rules: rejects incomplete, forged and contradictory submissions without losing the last checkpoint", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home, "dev", "REJ");
      const env = { env: home.env };
      const task = await runAddCommand({ title: "Guarded handoff", pathOptions: env });
      const first = await runCheckpointCommand({ cardKey: task.card.key, draft: validDraft(), pathOptions: env });

      // AC-61 through the CLI: no next action
      const missingNext = validDraft();
      const { nextAction: _omit, ...withoutNext } = missingNext;
      const cliMissing = await runCli(["comment", task.card.key, ...checkpointArgs(withoutNext)], home);
      assert.equal(cliMissing.exitCode, 1);
      assert.match(cliMissing.stderr, /next action is required/);

      const invalidDrafts: CheckpointDraft[] = [
        validDraft({ checks: [] }),
        validDraft({ checks: [{ result: "maybe", name: "npm test" }] }),
        validDraft({ completed: "   " }),
        validDraft({ code: {} }),
        validDraft({ code: { availability: "local_commit", branch: "feat/x" } }),
        validDraft({ code: { availability: "remote", branch: "feat/x", revision: "abc" } }),
        validDraft({ code: { availability: "local_edits", remoteRef: "origin/feat/x" } }),
        validDraft({ code: { availability: "none", branch: "feat/x" } }),
        validDraft({ remaining: "see faber-board:checkpoint above" }),
      ];
      for (const draft of invalidDrafts) {
        await assert.rejects(
          () => runCheckpointCommand({ cardKey: task.card.key, draft, pathOptions: env }),
          rejectsWith("INVALID_ARGUMENT"),
        );
      }

      // AC-80: reserved markers in ordinary comments are refused
      for (const body of ["faber-board:checkpoint {\"nextAction\":\"x\"}", "```faber-board\nnextAction: x\n```"]) {
        const forged = await runCli(["comment", task.card.key, body], home);
        assert.equal(forged.exitCode, 1);
        assert.match(forged.stderr, /reserved checkpoint marker/);
      }
      const freeText = await runCli(["comment", task.card.key, "--checkpoint", "free text"], home);
      assert.equal(freeText.exitCode, 1);

      const shown = await runShowCommand({ cardKey: task.card.key, pathOptions: env });
      assert.equal(shown.card.handoff.latest?.id, first.checkpoint.id);
      assert.equal(shown.card.handoff.history.length, 1);
      assert.equal(shown.card.comments.length, 1, "rejected submissions store nothing");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-63 and tampering: keeps the second checkpoint latest after an interrupted write and ignores forged stored rows", async () => {
    const home = await createDisposableHome();
    try {
      const databasePath = await initWriter(home, "dev", "CRASH");
      const env = { env: home.env };
      const task = await runAddCommand({ title: "Crash-safe handoff", pathOptions: env });
      await runCheckpointCommand({ cardKey: task.card.key, draft: validDraft({ nextAction: "First step." }), pathOptions: env });
      const second = await runCheckpointCommand({
        cardKey: task.card.key,
        draft: validDraft({ nextAction: "Second step." }),
        pathOptions: env,
      });

      // Interrupted submission: a write that never commits (process dies mid-transaction).
      const crashed = new DatabaseSync(databasePath);
      crashed.exec("BEGIN IMMEDIATE;");
      crashed
        .prepare(
          `INSERT INTO card_comments (card_key, author, kind, body, checkpoint_json, created_at)
           VALUES (?, 'dev-one', 'checkpoint', 'partial', ?, ?)`,
        )
        .run(task.card.key, JSON.stringify(validDraft({ nextAction: "Never committed." })), new Date().toISOString());
      crashed.close();

      // Forged rows written around Board: malformed payload and a payload missing a next action.
      const forger = new DatabaseSync(databasePath);
      try {
        const insert = forger.prepare(
          `INSERT INTO card_comments (card_key, author, kind, body, checkpoint_json, created_at)
           VALUES (?, 'intruder', 'checkpoint', 'forged', ?, ?)`,
        );
        insert.run(task.card.key, "{not json", new Date().toISOString());
        const { nextAction: _drop, ...incomplete } = validDraft();
        insert.run(task.card.key, JSON.stringify(incomplete), new Date().toISOString());
      } finally {
        forger.close();
      }

      const fresh = await runCli(["show", task.card.key, "--json"], home);
      assert.equal(fresh.exitCode, 0, fresh.stderr);
      const result = JSON.parse(fresh.stdout) as ShowCardResult;
      assert.equal(result.card.handoff.latest?.id, second.checkpoint.id);
      assert.equal(result.card.handoff.latest?.nextAction, "Second step.");
      assert.equal(result.card.handoff.history.length, 2);
      assert.equal(result.card.handoff.invalidCount, 2);

      const human = await runCli(["show", task.card.key], home);
      assert.match(human.stdout, /ignored 2 invalid checkpoint entries/);
    } finally {
      await home.cleanup();
    }
  });

  it("states that no checkpoint exists and refuses checkpoints from another identity on active work", async () => {
    const home = await createDisposableHome();
    try {
      await initWriter(home, "alpha", "OWN", "worker-alpha");
      await initWriter(home, "beta", "OWN", "worker-beta");
      const env = { env: home.env };
      const task = await runAddCommand({ title: "Owned", profileName: "alpha", pathOptions: env });

      const none = await runCli(["show", task.card.key, "--profile", "alpha"], home);
      assert.match(none.stdout, /Latest checkpoint: none recorded\./);

      await runMoveCommand({ cardKey: task.card.key, toStage: "in_progress", profileName: "alpha", pathOptions: env });
      await assert.rejects(
        () => runCheckpointCommand({ cardKey: task.card.key, draft: validDraft(), profileName: "beta", pathOptions: env }),
        rejectsWith("CONFLICT", "worker-alpha"),
      );
      const blocker = await runAddCommand({ title: "Blocker", profileName: "beta", pathOptions: env });
      await assert.rejects(
        () => runNeedsCommand({ cardKey: task.card.key, dependsOnKey: blocker.card.key, action: "add", profileName: "beta", pathOptions: env }),
        rejectsWith("CONFLICT", "worker-alpha"),
      );
    } finally {
      await home.cleanup();
    }
  });
});
