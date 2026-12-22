import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { readAuditRecords } from "../src/audit/logger.js";
import { runInitCommand } from "../src/commands/init.js";
import {
  runAddCommand,
  runCommentCommand,
  runEditCommand,
  runLinkCommand,
  runListCommand,
  runMoveCommand,
  runShowCommand,
  runTransferCommand,
} from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig, saveBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { createDisposableHome } from "./helpers/disposable.js";

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve("dist/cli.js");

async function runCliSubprocess(
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: options.cwd,
      env: options.env,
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

async function initTwoProfiles(env: NodeJS.ProcessEnv): Promise<{ databasePath: string }> {
  const first = await runInitCommand({
    profileName: "alpha",
    identity: "worker-alpha",
    access: "write",
    projectKey: "DEMO",
    pathOptions: { env },
  });
  assert.equal(first.preview, false);

  const second = await runInitCommand({
    profileName: "beta",
    identity: "worker-beta",
    access: "write",
    projectKey: "DEMO",
    pathOptions: { env },
  });
  assert.equal(second.preview, false);
  assert.equal(second.databasePath, first.databasePath);

  return { databasePath: first.databasePath };
}

describe("Everyday SQLite tasks, filters, ownership, conflicts, and transfer (FR-01, FR-04–06)", () => {
  it("AC-01 / round-trip: creates, edits, comments, links, filters, completes, and reopens by key across fresh CLI processes", async () => {
    const home = await createDisposableHome();
    try {
      const initRes = await runCliSubprocess(
        ["init", "--profile", "dev", "--identity", "dev-one", "--access", "write", "--project", "WORK", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(initRes.exitCode, 0, initRes.stderr);

      // 1. Add task with fields and labels
      const addRes = await runCliSubprocess(
        [
          "add",
          "Implement SQLite task lifecycle",
          "--description",
          "Initial implementation scope",
          "--priority",
          "2",
          "--label",
          "backend",
          "--label",
          "v0.1",
          "--start-date",
          "2026-12-20",
          "--due-date",
          "2026-12-25",
          "--model",
          "medium",
          "--effort",
          "low",
          "--json",
        ],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(addRes.exitCode, 0, addRes.stderr);
      const added = JSON.parse(addRes.stdout) as {
        board: { profileName: string; provider: string; projectKey: string };
        card: {
          key: string;
          stage: string;
          priority: number;
          labels: string[];
          startDate: string;
          dueDate: string;
          version: number;
        };
      };
      assert.equal(added.board.profileName, "dev");
      assert.equal(added.card.key, "WORK-1");
      assert.equal(added.card.stage, "backlog");
      assert.equal(added.card.priority, 2);
      assert.deepEqual(added.card.labels, ["backend", "v0.1"]);
      assert.equal(added.card.startDate, "2026-12-20");
      assert.equal(added.card.dueDate, "2026-12-25");
      assert.equal(added.card.version, 1);

      // Add a second card in ready stage to test list filters
      const addReadyRes = await runCliSubprocess(
        ["add", "Ready follow-up task", "--stage", "ready", "--priority", "4", "--label", "docs", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(addReadyRes.exitCode, 0, addReadyRes.stderr);

      // 2. Edit task with optimistic version check (and verify stale version conflict AC-10)
      const editRes = await runCliSubprocess(
        [
          "edit",
          "WORK-1",
          "--title",
          "Implement SQLite task lifecycle (updated)",
          "--add-label",
          "cli",
          "--version",
          "1",
          "--json",
        ],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(editRes.exitCode, 0, editRes.stderr);
      const edited = JSON.parse(editRes.stdout) as { card: { version: number; labels: string[] } };
      assert.equal(edited.card.version, 2);
      assert.deepEqual(edited.card.labels, ["backend", "cli", "v0.1"]);

      const staleEdit = await runCliSubprocess(
        ["edit", "WORK-1", "--title", "Stale write", "--version", "1", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(staleEdit.exitCode, 1);
      const staleErr = JSON.parse(staleEdit.stderr) as { error: { code: string } };
      assert.equal(staleErr.error.code, "CONFLICT");

      // 3. Move to in_progress -> claims ownership
      const startRes = await runCliSubprocess(["move", "WORK-1", "in_progress", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(startRes.exitCode, 0, startRes.stderr);
      const started = JSON.parse(startRes.stdout) as {
        ownershipBoundary: string;
        card: { stage: string; assignee: string | null; version: number };
      };
      assert.equal(started.card.stage, "in_progress");
      assert.equal(started.card.assignee, "dev-one");
      assert.match(started.ownershipBoundary, /dev-one/);

      // 4. Add comment and typed link while in_progress
      const commentRes = await runCliSubprocess(
        ["comment", "WORK-1", "PRIVATE_NOTE_NOT_FOR_AUDIT: verified edge cases", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(commentRes.exitCode, 0, commentRes.stderr);

      const linkRes = await runCliSubprocess(
        [
          "link",
          "WORK-1",
          "https://github.com/example/repo/pull/42",
          "--kind",
          "pr",
          "--label",
          "Implementation PR",
          "--json",
        ],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(linkRes.exitCode, 0, linkRes.stderr);

      // 5. List with filters (AC-01): active, stage, label, priority, assignee, updated-since
      const activeList = await runCliSubprocess(["list", "--active", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(activeList.exitCode, 0, activeList.stderr);
      const activeData = JSON.parse(activeList.stdout) as { cards: { key: string; stage: string }[] };
      assert.equal(activeData.cards.length, 2);

      const filteredList = await runCliSubprocess(
        ["list", "--stage", "in_progress", "--assignee", "dev-one", "--priority", "2", "--label", "cli", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(filteredList.exitCode, 0, filteredList.stderr);
      const filteredData = JSON.parse(filteredList.stdout) as {
        cards: { key: string; stage: string; priority: number; labels: string[] }[];
      };
      assert.equal(filteredData.cards.length, 1);
      assert.equal(filteredData.cards[0]?.key, "WORK-1");

      // 6. Complete task (move to done) -> releases active ownership
      const doneRes = await runCliSubprocess(["move", "WORK-1", "done", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(doneRes.exitCode, 0, doneRes.stderr);
      const completed = JSON.parse(doneRes.stdout) as {
        card: { stage: string; assignee: string | null };
      };
      assert.equal(completed.card.stage, "done");
      assert.equal(completed.card.assignee, null);

      // 7. Reopen by key in a fresh process (show + move back to ready)
      const showDone = await runCliSubprocess(["show", "WORK-1", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(showDone.exitCode, 0, showDone.stderr);
      const shown = JSON.parse(showDone.stdout) as {
        card: {
          key: string;
          stage: string;
          comments: { body: string }[];
          links: { kind: string; url: string }[];
        };
      };
      assert.equal(shown.card.stage, "done");
      assert.equal(shown.card.comments.length, 1);
      assert.equal(shown.card.links.length, 1);
      assert.equal(shown.card.links[0]?.kind, "pr");

      const reopenRes = await runCliSubprocess(["move", "WORK-1", "ready", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(reopenRes.exitCode, 0, reopenRes.stderr);
      const reopened = JSON.parse(reopenRes.stdout) as { card: { stage: string } };
      assert.equal(reopened.card.stage, "ready");

      // 8. Verify audit log recorded intents/outcomes without leaking user content (AC-133)
      const paths = resolveBoardPaths({ env: home.env });
      const auditEntries = await readAuditRecords(paths.auditLogFile);
      assert.ok(auditEntries.length >= 10);
      const rawAudit = JSON.stringify(auditEntries);
      assert.equal(rawAudit.includes("PRIVATE_NOTE_NOT_FOR_AUDIT"), false);
      assert.equal(rawAudit.includes("Implement SQLite task lifecycle"), false);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-02 / AC-03 / AC-04: surfaces unmapped native columns on read, rejects unmapped move targets, and blocks start on cancelled dependencies", async () => {
    const home = await createDisposableHome();
    try {
      const init = await runInitCommand({
        profileName: "dev",
        identity: "dev-one",
        access: "write",
        projectKey: "SPEC",
        pathOptions: { env: home.env },
      });
      assert.equal(init.preview, false);

      const dep = await runAddCommand({
        title: "Prerequisite task",
        pathOptions: { env: home.env },
      });
      const target = await runAddCommand({
        title: "Dependent task",
        pathOptions: { env: home.env },
      });

      // Cancel prerequisite and wire dependency in SQLite
      await runMoveCommand({
        cardKey: dep.card.key,
        toStage: "cancelled",
        pathOptions: { env: home.env },
      });

      const db = new DatabaseSync(init.databasePath);
      try {
        db.prepare(
          "INSERT INTO card_dependencies (card_key, depends_on_key, created_at) VALUES (?, ?, ?)",
        ).run(target.card.key, dep.card.key, new Date().toISOString());
        // Place a third card in an unmapped native column for AC-02
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO cards (key, project_key, title, description, stage, native_column, type, priority, version, created_at, updated_at)
           VALUES ('SPEC-99', 'SPEC', 'Custom column task', '', NULL, 'Custom Triage', 'task', 3, 1, ?, ?)`,
        ).run(now, now);
      } finally {
        db.close();
      }

      // AC-04: cancelled prerequisite still blocks starting dependent task
      await assert.rejects(
        () =>
          runMoveCommand({
            cardKey: target.card.key,
            toStage: "in_progress",
            pathOptions: { env: home.env },
          }),
        (err: unknown) =>
          isBoardError(err) &&
          err.code === "CONFLICT" &&
          err.message.includes(dep.card.key),
      );

      // AC-02: reading card in unmapped column succeeds transparently
      const shownUnmapped = await runShowCommand({
        cardKey: "SPEC-99",
        pathOptions: { env: home.env },
      });
      assert.equal(shownUnmapped.card.stage, null);
      assert.equal(shownUnmapped.card.unmappedStage, true);
      assert.equal(shownUnmapped.card.nativeColumn, "Custom Triage");

      // AC-03: remove waiting_release from stageMapping and verify move rejects with configured stages
      const paths = resolveBoardPaths({ env: home.env });
      const config = await loadBoardConfig(paths.configFile);
      assert.ok(config !== null);
      const devProfile = config.profiles["dev"];
      assert.ok(devProfile !== undefined);
      const { waiting_release: _omitted, ...partialMapping } = devProfile.stageMapping;
      await saveBoardConfig(paths.configFile, {
        ...config,
        profiles: {
          ...config.profiles,
          dev: {
            ...devProfile,
            stageMapping: partialMapping,
          },
        },
      });

      await assert.rejects(
        () =>
          runMoveCommand({
            cardKey: dep.card.key,
            toStage: "waiting_release",
            pathOptions: { env: home.env },
          }),
        (err: unknown) =>
          isBoardError(err) &&
          err.code === "INVALID_ARGUMENT" &&
          err.message.includes("waiting_release") &&
          err.message.includes("Configured stages:"),
      );
    } finally {
      await home.cleanup();
    }
  });

  it("AC-22: default read-only profile denies task writes via CLI and records denied audit entry", async () => {
    const home = await createDisposableHome();
    try {
      const initRes = await runCliSubprocess(["init", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(initRes.exitCode, 0, initRes.stderr);

      const addRes = await runCliSubprocess(["add", "Should be denied", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(addRes.exitCode, 1);
      const errBody = JSON.parse(addRes.stderr) as { ok: boolean; error: { code: string } };
      assert.equal(errBody.ok, false);
      assert.equal(errBody.error.code, "ACCESS_DENIED");

      const paths = resolveBoardPaths({ env: home.env });
      const records = await readAuditRecords(paths.auditLogFile);
      assert.equal(
        records.some((r) => r.kind === "denied" && r.operation === "add"),
        true,
      );
    } finally {
      await home.cleanup();
    }
  });

  it("AC-33: resolves concurrent starts from two distinct profiles in separate processes with exactly one winner", async () => {
    const home = await createDisposableHome();
    try {
      await initTwoProfiles(home.env);

      const created = await runAddCommand({
        profileName: "alpha",
        title: "Contested race task",
        stage: "ready",
        pathOptions: { env: home.env },
      });

      // Spawn two separate CLI processes with distinct profiles simultaneously
      const [resAlpha, resBeta] = await Promise.all([
        runCliSubprocess(
          ["move", created.card.key, "in_progress", "--profile", "alpha", "--json"],
          { cwd: home.rootDir, env: home.env },
        ),
        runCliSubprocess(
          ["move", created.card.key, "in_progress", "--profile", "beta", "--json"],
          { cwd: home.rootDir, env: home.env },
        ),
      ]);

      const successes = [resAlpha, resBeta].filter((r) => r.exitCode === 0);
      const failures = [resAlpha, resBeta].filter((r) => r.exitCode !== 0);

      assert.equal(successes.length, 1, `Expected exactly 1 winner, got ${successes.length}`);
      assert.equal(failures.length, 1, `Expected exactly 1 loser, got ${failures.length}`);

      const loserError = JSON.parse(failures[0]!.stderr) as { error: { code: string } };
      assert.equal(loserError.error.code, "CONFLICT");

      const shown = await runShowCommand({
        cardKey: created.card.key,
        profileName: "alpha",
        pathOptions: { env: home.env },
      });
      assert.equal(shown.card.stage, "in_progress");
      assert.ok(
        shown.card.assignee === "worker-alpha" || shown.card.assignee === "worker-beta",
        `Unexpected owner: ${String(shown.card.assignee)}`,
      );
    } finally {
      await home.cleanup();
    }
  });

  it("reads from several processes at once wait for the database instead of failing", async () => {
    const home = await createDisposableHome();
    try {
      await initTwoProfiles(home.env);
      const created = await runAddCommand({ profileName: "alpha", title: "Read by many", pathOptions: { env: home.env } });
      const failures: string[] = [];
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let i = 0; i < 40; i++) {
          const res = await runCliSubprocess(["show", created.card.key, "--profile", "alpha", "--json"], { cwd: home.rootDir, env: home.env });
          if (res.exitCode !== 0) failures.push(res.stderr);
        }
      }));
      assert.deepEqual(failures, []);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-69 / AC-120 / AC-123: rejects noninteractive transfer, transfers interactively, rejects former owner, and allows same-profile resume", async () => {
    const home = await createDisposableHome();
    try {
      await initTwoProfiles(home.env);

      const created = await runAddCommand({
        profileName: "alpha",
        title: "Transferable task",
        stage: "ready",
        pathOptions: { env: home.env },
      });

      // Alpha starts the task
      const started = await runMoveCommand({
        profileName: "alpha",
        cardKey: created.card.key,
        toStage: "in_progress",
        pathOptions: { env: home.env },
      });
      assert.equal(started.card.assignee, "worker-alpha");

      // AC-120: fresh CLI process with the SAME profile identity resumes and writes cleanly
      const checkpoint = ["comment", created.card.key, "--checkpoint", "--done", "Work done", "--check", "passed:local check",
        "--remaining", "Review", "--next", "Resume", "--code", "none", "--profile", "alpha", "--json"];
      const sameIdentityCheckpoint = await runCliSubprocess(checkpoint, { cwd: home.rootDir, env: home.env });
      assert.equal(sameIdentityCheckpoint.exitCode, 0, sameIdentityCheckpoint.stderr);

      // AC-123: noninteractive CLI subprocess invoking transfer MUST be refused
      const nonInteractiveTransfer = await runCliSubprocess(
        ["transfer", created.card.key, "--to", "worker-beta", "--profile", "alpha", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(nonInteractiveTransfer.exitCode, 1);
      const nonIntErr = JSON.parse(nonInteractiveTransfer.stderr) as { error: { code: string } };
      assert.equal(nonIntErr.error.code, "ACCESS_DENIED");

      // Unresolvable target owner must be refused even when interactive
      await assert.rejects(
        () =>
          runTransferCommand({
            profileName: "alpha",
            cardKey: created.card.key,
            toTarget: "nonexistent-user",
            isInteractive: true,
            confirmPrompt: async () => true,
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "NOT_FOUND",
      );

      // Declined confirmation leaves owner unchanged
      await assert.rejects(
        () =>
          runTransferCommand({
            profileName: "alpha",
            cardKey: created.card.key,
            toTarget: "worker-beta",
            isInteractive: true,
            confirmPrompt: async () => false,
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "ACCESS_DENIED",
      );

      // Confirmed interactive transfer succeeds and prompts with task + current + proposed owners
      let promptSeen = "";
      const transferred = await runTransferCommand({
        profileName: "alpha",
        cardKey: created.card.key,
        toTarget: "beta", // resolves profile name -> identity "worker-beta"
        isInteractive: true,
        confirmPrompt: async (ctx) => {
          promptSeen = `${ctx.cardKey}:${ctx.currentOwner}->${ctx.targetOwner}`;
          return true;
        },
        pathOptions: { env: home.env },
      });
      assert.equal(promptSeen, `${created.card.key}:worker-alpha->worker-beta`);
      assert.equal(transferred.previousOwner, "worker-alpha");
      assert.equal(transferred.newOwner, "worker-beta");
      assert.equal(transferred.card.assignee, "worker-beta");

      const staleCheckpoint = await runCliSubprocess(checkpoint, { cwd: home.rootDir, env: home.env });
      assert.equal(staleCheckpoint.exitCode, 1);
      assert.match(staleCheckpoint.stderr, /CONFLICT/);

      // AC-69: former owner (alpha) is rejected on comment, edit, link, and move
      await assert.rejects(
        () =>
          runCommentCommand({
            profileName: "alpha",
            cardKey: created.card.key,
            body: "Stale owner attempt",
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "CONFLICT",
      );

      await assert.rejects(
        () =>
          runEditCommand({
            profileName: "alpha",
            cardKey: created.card.key,
            title: "Stale owner edit",
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "CONFLICT",
      );

      await assert.rejects(
        () =>
          runLinkCommand({
            profileName: "alpha",
            cardKey: created.card.key,
            kind: "pr",
            url: "https://github.com/example/repo/pull/99",
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "CONFLICT",
      );

      await assert.rejects(
        () =>
          runMoveCommand({
            profileName: "alpha",
            cardKey: created.card.key,
            toStage: "done",
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "CONFLICT",
      );

      // New owner (beta) can comment and complete the task in a fresh process
      const newOwnerComment = await runCliSubprocess(
        ["comment", created.card.key, "Continuing work after transfer", "--profile", "beta", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(newOwnerComment.exitCode, 0, newOwnerComment.stderr);

      const newOwnerDone = await runCliSubprocess(
        ["move", created.card.key, "done", "--profile", "beta", "--json"],
        { cwd: home.rootDir, env: home.env },
      );
      assert.equal(newOwnerDone.exitCode, 0, newOwnerDone.stderr);

      const finalCard = await runShowCommand({
        cardKey: created.card.key,
        profileName: "beta",
        pathOptions: { env: home.env },
      });
      assert.equal(finalCard.card.stage, "done");
      assert.equal(finalCard.card.assignee, null);
      assert.equal(finalCard.card.comments.length, 2);

      // List returns zero active tasks now
      const remainingActive = await runListCommand({
        profileName: "beta",
        active: true,
        pathOptions: { env: home.env },
      });
      assert.equal(remainingActive.cards.length, 0);
    } finally {
      await home.cleanup();
    }
  });
});
