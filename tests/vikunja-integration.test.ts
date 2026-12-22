import * as assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { runVikunjaConnectCommand } from "../src/commands/connect-vikunja.js";
import { runInitCommand } from "../src/commands/init.js";
import { runDoctorCommand } from "../src/commands/doctor.js";
import {
  runAddCommand,
  runCommentCommand,
  runEditCommand,
  runListCommand,
  runMoveCommand,
  runNeedsCommand,
  runShowCommand,
  runTransferCommand,
} from "../src/commands/tasks.js";
import { isBoardError } from "../src/domain/errors.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import {
  createSqliteBoard,
  createVikunjaBoard,
  createVikunjaProject,
  runCli,
  startRecordingProxy,
  type BoardUnderTest,
} from "./helpers/boards.js";
import {
  READ_PERMISSIONS,
  resolveVikunjaArchive,
  startDisposableVikunja,
  type DisposableVikunja,
} from "./helpers/vikunja.js";

/** Vikunja-specific connection, mapping, completion and ownership behavior (FR-01–03, FR-06). */

const archive = resolveVikunjaArchive();

function rejectsWith(code: string, fragment?: string): (err: unknown) => boolean {
  return (err: unknown) =>
    isBoardError(err) && err.code === code && (fragment === undefined || err.message.includes(fragment));
}

function taskId(key: string): number {
  return Number(key.slice(key.lastIndexOf("-") + 1));
}

describe(
  "Existing Vikunja connection (disposable native v2.9.1, no Docker)",
  { skip: archive === null ? "pinned Vikunja archive not found (set FABER_BOARD_VIKUNJA_ARCHIVE)" : false },
  () => {
    let v: DisposableVikunja;
    before(async () => {
      if (archive !== null) v = await startDisposableVikunja(archive);
    });
    after(async () => {
      if (archive !== null) await v.stop();
    });

    async function withBoard(fn: (board: BoardUnderTest) => Promise<void>): Promise<void> {
      const board = await createVikunjaBoard(v);
      try {
        await fn(board);
      } finally {
        await board.cleanup();
      }
    }

    async function adminTask(id: number): Promise<{ done: boolean; assignees: { username: string }[] | null }> {
      return (await v.api("GET", `/tasks/${id}`, undefined, v.adminToken)).json as {
        done: boolean;
        assignees: { username: string }[] | null;
      };
    }

    it("AC-137: reconciles Kanban membership past the first bucket page", async () => {
      await withBoard(async (board) => {
        const project = board.vikunja;
        assert.ok(project !== undefined);
        let lastId = 0;
        for (let i = 0; i < 55; i++) {
          const result = await v.api("PUT", `/projects/${project.projectId}/tasks`, { title: `Card ${i}` }, v.adminToken);
          assert.equal(result.status, 201);
          lastId = (result.json as { id: number }).id;
        }
        const pathOptions = { env: board.home.env };
        const listed = await runListCommand({ pathOptions, limit: 100 });
        assert.equal(listed.cards.length, 55);
        assert.equal(new Set(listed.cards.map((card) => card.key)).size, 55);
        const key = `${board.projectKey}-${lastId}`;
        const shown = await runShowCommand({ pathOptions, cardKey: key });
        const stage = shown.card.stage;
        assert.ok(stage !== null);
        assert.equal((await runListCommand({ pathOptions, stage, limit: 100 })).cards.length, 55);
      });
    });

    it("AC-137: lists exactly one full bucket page (50) and one card past it (51) once each", async () => {
      await withBoard(async (board) => {
        const project = board.vikunja;
        assert.ok(project !== undefined);
        const pathOptions = { env: board.home.env };
        const ids: number[] = [];
        const addCards = async (count: number): Promise<void> => {
          for (let i = 0; i < count; i++) {
            const result = await v.api("PUT", `/projects/${project.projectId}/tasks`, { title: `Boundary ${ids.length}` }, v.adminToken);
            assert.equal(result.status, 201);
            ids.push((result.json as { id: number }).id);
          }
        };
        const expectAll = async (): Promise<void> => {
          const expected = ids.map((id) => `${board.projectKey}-${id}`).sort();
          const listed = await runListCommand({ pathOptions, limit: 100 });
          assert.deepEqual(listed.cards.map((card) => card.key).sort(), expected, `all ${ids.length} cards, each once`);
          const last = await runShowCommand({ pathOptions, cardKey: expected.at(-1) ?? "" });
          assert.ok(last.card.stage !== null);
          const filtered = await runListCommand({ pathOptions, stage: last.card.stage, limit: 100 });
          assert.equal(filtered.cards.length, ids.length, "stage-filtered read sees the same cards");
        };

        await addCards(50);
        await expectAll();
        await addCards(1);
        await expectAll();
      });
    });

    it("AC-135: preserves profile setup kinds in both directions", async () => {
      await withBoard(async (board) => {
        const remote = { env: board.home.env };
        await assert.rejects(() => runInitCommand({ pathOptions: remote }), rejectsWith("CONFLICT"));
        assert.equal((await runListCommand({ pathOptions: remote })).board.provider, "vikunja");
      });
      const local = await createSqliteBoard();
      try {
        const pathOptions = { env: local.home.env };
        await assert.rejects(() => runVikunjaConnectCommand({
          baseUrl: v.baseUrl,
          profileName: "dev",
          project: "1",
          pathOptions,
          readToken: async () => assert.fail("A profile collision must be refused before reading a token"),
        }), rejectsWith("CONFLICT"));
        assert.equal((await runListCommand({ pathOptions })).board.provider, "sqlite");
      } finally {
        await local.cleanup();
      }
    });

    it("AC-90 / read-only setup: connecting through the CLI and reading sends only GET requests", async () => {
      const fixture = await createVikunjaProject(v);
      const readToken = await v.createToken("read-only", READ_PERMISSIONS);
      // Seed one task with the harness so reads have something to show.
      const seeded = await v.api("PUT", `/projects/${fixture.projectId}/tasks`, { title: "Seeded" }, v.adminToken);
      const proxy = await startRecordingProxy(v.baseUrl);
      const home = await createDisposableHome();
      try {
        const connected = await runCli(
          ["init", "--provider", "vikunja", "--url", proxy.url, "--project", String(fixture.projectId), "--profile", "ro", "--json"],
          home,
          { FABER_BOARD_VIKUNJA_TOKEN: readToken },
        );
        assert.equal(connected.exitCode, 0, connected.stderr);
        const result = JSON.parse(connected.stdout) as { access: string; stageMapping: Record<string, string>; projectKey: string };
        assert.equal(result.access, "read");
        assert.ok(!connected.stdout.includes(readToken), "the token never appears in output");

        const listed = await runCli(["list", "--json"], home);
        assert.equal(listed.exitCode, 0, listed.stderr);
        const key = `${result.projectKey}-${(seeded.json as { id: number }).id}`;
        assert.equal((await runCli(["show", key], home)).exitCode, 0);
        const denied = await runCli(["comment", key, "hello"], home);
        assert.equal(denied.exitCode, 1);
        assert.equal((await runCli(["doctor", "--json"], home)).exitCode, 0);

        assert.ok(proxy.requests.length > 0);
        assert.deepEqual(
          proxy.requests.filter((r) => r.method !== "GET"),
          [],
          "no provider mutation during setup, reads, denied writes or diagnostics",
        );
      } finally {
        await proxy.close();
        await home.cleanup();
      }
    });

    it("AC-118 / AC-121 / AC-105: reports the Vikunja backup procedure, shared-account ownership, and copies nothing between connections", async () => {
      const sqlite = await createSqliteBoard();
      try {
        await runAddCommand({ title: "Local only", pathOptions: { env: sqlite.home.env } });
        const fixture = await createVikunjaProject(v);
        const connected = await runVikunjaConnectCommand({
          baseUrl: v.baseUrl,
          project: String(fixture.projectId),
          readToken: async () => fixture.token,
          profileName: "remote",
          access: "write",
          pathOptions: { env: sqlite.home.env },
        });
        assert.ok(!connected.preview);
        assert.match(connected.backupGuide, /backups\.md#vikunja/);
        assert.match(connected.backupNote, /attachment/);
        assert.match(connected.ownershipBoundary, /without a separate lock per client/);

        const env = { env: sqlite.home.env };
        assert.deepEqual((await runListCommand({ pathOptions: env })).cards, [], "switching copied no SQLite card");
        await runAddCommand({ title: "Remote only", pathOptions: env });
        const local = await runListCommand({ profileName: "dev", pathOptions: env });
        assert.deepEqual(local.cards.map((c) => c.title), ["Local only"]);

        const doctor = await runDoctorCommand({ pathOptions: env });
        assert.equal(doctor.ok, true, JSON.stringify(doctor.checks));
        assert.match(doctor.backupGuide, /#vikunja/);
        assert.ok(doctor.checks.some((c) => c.id === "backup" && /attachment/.test(c.message)));

        // AC-121: a second client on the same account reads the boundary and resumes by key.
        const task = await runAddCommand({ title: "Shared", pathOptions: env });
        await runMoveCommand({ cardKey: task.card.key, toStage: "in_progress", pathOptions: env });
        const otherClient = await runCli(["comment", task.card.key, "second client here", "--profile", "remote"], sqlite.home);
        assert.equal(otherClient.exitCode, 0, otherClient.stderr);
        const shown = await runShowCommand({ cardKey: task.card.key, pathOptions: env });
        assert.match(shown.ownershipBoundary, /owns its tasks together, without a separate lock per client/);
      } finally {
        await sqlite.cleanup();
      }
    });

    it("AC-124: resolves the stage from the configured view and refuses to guess between Kanban views", async () => {
      const fixture = await createVikunjaProject(v);
      const second = await v.api("PUT", `/projects/${fixture.projectId}/views`, { title: "Second board", view_kind: "kanban", bucket_configuration_mode: "manual" }, v.adminToken);
      assert.equal(second.status, 201, JSON.stringify(second.json));
      const secondViewId = (second.json as { id: number }).id;
      const secondBuckets = (await v.api("GET", `/projects/${fixture.projectId}/views/${secondViewId}/buckets`, undefined, v.adminToken)).json as { id: number; title: string }[];
      const task = (await v.api("PUT", `/projects/${fixture.projectId}/tasks`, { title: "Two views" }, v.adminToken)).json as { id: number };
      const doing = secondBuckets.find((b) => b.title === "Doing");
      assert.ok(doing !== undefined);
      await v.api("POST", `/projects/${fixture.projectId}/views/${secondViewId}/buckets/${doing.id}/tasks`, { task_id: task.id }, v.adminToken);

      const home: DisposableHome = await createDisposableHome();
      try {
        await assert.rejects(
          () => runVikunjaConnectCommand({ baseUrl: v.baseUrl, project: String(fixture.projectId), readToken: async () => fixture.token, pathOptions: { env: home.env } }),
          rejectsWith("INVALID_ARGUMENT", "several Kanban views"),
        );
        const first = await runVikunjaConnectCommand({ baseUrl: v.baseUrl, project: String(fixture.projectId), viewId: fixture.viewId, profileName: "first", readToken: async () => fixture.token, pathOptions: { env: home.env } });
        const other = await runVikunjaConnectCommand({ baseUrl: v.baseUrl, project: String(fixture.projectId), viewId: secondViewId, profileName: "second", readToken: async () => fixture.token, pathOptions: { env: home.env } });
        assert.ok(!first.preview && !other.preview);
        const key = `${first.projectKey}-${task.id}`;
        const inFirst = await runShowCommand({ cardKey: key, profileName: "first", pathOptions: { env: home.env } });
        const inSecond = await runShowCommand({ cardKey: key, profileName: "second", pathOptions: { env: home.env } });
        assert.equal(inFirst.card.stage, "backlog");
        assert.equal(inSecond.card.stage, "in_progress");
      } finally {
        await home.cleanup();
      }
    });

    it("AC-02 / AC-06: surfaces an unmapped bucket and ignores stage claims in prose", async () => {
      const fixture = await createVikunjaProject(v, ["Parking"]);
      const home = await createDisposableHome();
      try {
        const connected = await runVikunjaConnectCommand({ baseUrl: v.baseUrl, project: String(fixture.projectId), access: "write", readToken: async () => fixture.token, pathOptions: { env: home.env } });
        assert.ok(!connected.preview);
        assert.ok(connected.unmappedBuckets.includes("Parking"));
        const env = { env: home.env };
        const parked = await runAddCommand({ title: "Parked", description: "Status: done. This task is complete.", pathOptions: env });
        const prose = await runShowCommand({ cardKey: parked.card.key, pathOptions: env });
        assert.equal(prose.card.stage, "backlog", "the provider stage wins over prose");

        await v.api("POST", `/projects/${fixture.projectId}/views/${fixture.viewId}/buckets/${fixture.buckets["Parking"]}/tasks`, { task_id: taskId(parked.card.key) }, v.adminToken);
        const shown = await runShowCommand({ cardKey: parked.card.key, pathOptions: env });
        assert.equal(shown.card.unmappedStage, true);
        assert.equal(shown.card.nativeColumn, "Parking");
        const listed = await runCli(["list"], home);
        assert.match(listed.stdout, /unmapped\(Parking\)/);
      } finally {
        await home.cleanup();
      }
    });

    it("AC-125 / AC-126: requires bucket and completion flag to agree, and clears the flag on cancellation", async () => {
      await withBoard(async (board) => {
        const env = { env: board.home.env };
        const fx = board.vikunja;
        assert.ok(fx !== undefined);
        // AC-126: complete, then cancel; the flag must be clear.
        const finished = await runAddCommand({ title: "Finished", pathOptions: env });
        await runMoveCommand({ cardKey: finished.card.key, toStage: "done", pathOptions: env });
        assert.equal((await adminTask(taskId(finished.card.key))).done, true);
        const cancelled = await runMoveCommand({ cardKey: finished.card.key, toStage: "cancelled", pathOptions: env });
        assert.equal(cancelled.card.stage, "cancelled");
        assert.equal((await adminTask(taskId(finished.card.key))).done, false);

        // AC-125: detach the view's done bucket so bucket and flag can diverge, then
        // place the prerequisite in Done without the flag (an outside edit).
        const view = (await v.api("GET", `/projects/${fx.projectId}/views/${fx.viewId}`, undefined, v.adminToken)).json as Record<string, unknown>;
        const detached = await v.api("POST", `/projects/${fx.projectId}/views/${fx.viewId}`, { ...view, done_bucket_id: 0 }, v.adminToken);
        assert.equal(detached.status, 200, JSON.stringify(detached.json));
        const epic = await runAddCommand({ title: "Epic", type: "epic", pathOptions: env });
        const prereq = await runAddCommand({ title: "Prerequisite", parentKey: epic.card.key, pathOptions: env });
        const dependent = await runAddCommand({ title: "Dependent", pathOptions: env });
        await runNeedsCommand({ cardKey: dependent.card.key, dependsOnKey: prereq.card.key, action: "add", pathOptions: env });
        await v.api("POST", `/projects/${fx.projectId}/views/${fx.viewId}/buckets/${fx.buckets["Done"]}/tasks`, { task_id: taskId(prereq.card.key) }, v.adminToken);
        assert.equal((await adminTask(taskId(prereq.card.key))).done, false);

        const shownPrereq = await runShowCommand({ cardKey: prereq.card.key, pathOptions: env });
        assert.ok((shownPrereq.card.providerWarnings ?? []).some((w) => w.code === "COMPLETION_CONFLICT"));
        const shownEpic = await runShowCommand({ cardKey: epic.card.key, pathOptions: env });
        assert.equal(shownEpic.card.epicProgress?.summary, null);
        assert.equal(shownEpic.card.epicProgress?.completed, 0);
        assert.ok(shownEpic.card.providerWarnings?.some((w) => w.code === "COMPLETION_CONFLICT"));
        await assert.rejects(
          () => runMoveCommand({ cardKey: dependent.card.key, toStage: "in_progress", pathOptions: env }),
          rejectsWith("CONFLICT", "completion conflict"),
        );

        // Board's own move to done sets the flag explicitly when the view no longer couples it.
        const repaired = await runMoveCommand({ cardKey: prereq.card.key, toStage: "done", pathOptions: env });
        assert.equal(repaired.card.stage, "done");
        assert.equal((await adminTask(taskId(prereq.card.key))).done, true);
        const started = await runMoveCommand({ cardKey: dependent.card.key, toStage: "in_progress", pathOptions: env });
        assert.equal(started.card.stage, "in_progress");
      });
    });

    it("AC-122 / AC-106: never displaces another account's assignment and reports best-effort starts", async () => {
      const other = await v.createUser(`other${Date.now() % 100000}`);
      await withBoard(async (board) => {
        const env = { env: board.home.env };
        const fx = board.vikunja;
        assert.ok(fx !== undefined);
        const otherName = ((await v.api("GET", "/user", undefined, other.token)).json as { username: string }).username;
        const shared = await v.api("PUT", `/projects/${fx.projectId}/users`, { username: otherName, permission: 1 }, v.adminToken);
        assert.equal(shared.status, 201, JSON.stringify(shared.json));

        const theirs = await runAddCommand({ title: "Theirs", pathOptions: env });
        const assign = await v.api("PUT", `/tasks/${taskId(theirs.card.key)}/assignees`, { user_id: other.id }, v.adminToken);
        assert.equal(assign.status, 201, JSON.stringify(assign.json));
        await assert.rejects(
          () => runMoveCommand({ cardKey: theirs.card.key, toStage: "in_progress", pathOptions: env }),
          rejectsWith("CONFLICT", otherName),
        );
        const after = await adminTask(taskId(theirs.card.key));
        assert.deepEqual((after.assignees ?? []).map((a) => a.username), [otherName]);
        const stillBacklog = await runShowCommand({ cardKey: theirs.card.key, pathOptions: env });
        assert.equal(stillBacklog.card.stage, "backlog");

        const mine = await runAddCommand({ title: "Mine", pathOptions: env });
        const started = await runMoveCommand({ cardKey: mine.card.key, toStage: "in_progress", pathOptions: env });
        assert.ok(started.warnings.some((w) => w.code === "BEST_EFFORT_ASSIGNMENT"));
        assert.equal(started.card.assignee, board.identity);
        const assignedAnother = await v.api("PUT", `/tasks/${taskId(mine.card.key)}/assignees`, { user_id: other.id }, v.adminToken);
        assert.equal(assignedAnother.status, 201);
        await assert.rejects(
          () => runCommentCommand({ cardKey: mine.card.key, body: "Requires one owner", pathOptions: env }),
          rejectsWith("CONFLICT", "one verified current owner"),
        );
      });
    });

    it("AC-69 / AC-120: same-account checkpoints resume and a transfer invalidates the former owner", async () => {
      const other = await v.createUser(`checkpoint${Date.now() % 100000}`);
      await withBoard(async (board) => {
        const env = { env: board.home.env };
        const fx = board.vikunja;
        assert.ok(fx !== undefined);
        const otherName = ((await v.api("GET", "/user", undefined, other.token)).json as { username: string }).username;
        const shared = await v.api("PUT", `/projects/${fx.projectId}/users`, { username: otherName, permission: 1 }, v.adminToken);
        assert.equal(shared.status, 201);
        const { card } = await runAddCommand({ title: "Checkpoint ownership", pathOptions: env });
        await runMoveCommand({ cardKey: card.key, toStage: "in_progress", pathOptions: env });
        const checkpoint = ["comment", card.key, "--checkpoint", "--done", "Work done", "--check", "passed:local check",
          "--remaining", "Review", "--next", "Resume", "--code", "none", "--json"];
        const saved = await runCli(checkpoint, board.home);
        assert.equal(saved.exitCode, 0, saved.stderr);
        await runTransferCommand({ cardKey: card.key, toTarget: otherName, isInteractive: true, confirmPrompt: async () => true, pathOptions: env });
        const stale = await runCli(checkpoint, board.home);
        assert.equal(stale.exitCode, 1);
        assert.match(stale.stderr, /CONFLICT/);
        const shown = await runShowCommand({ cardKey: card.key, pathOptions: env });
        assert.equal(shown.card.handoff.history.length, 1);
        assert.equal(shown.card.assignee, otherName);
      });
    });

    it("AC-83 vs AC-10: Vikunja edits warn about best-effort checks; SQLite rejects stale conditional edits without that warning", async () => {
      await withBoard(async (board) => {
        const env = { env: board.home.env };
        const card = await runAddCommand({ title: "Timestamps", pathOptions: env });
        const edited = await runEditCommand({ cardKey: card.card.key, description: "New text", pathOptions: env });
        assert.ok(edited.warnings.some((w) => w.code === "BEST_EFFORT_CONFLICT_CHECK"));
        await assert.rejects(
          () => runEditCommand({ cardKey: card.card.key, description: "Stale", expectedVersion: 1, pathOptions: env }),
          rejectsWith("CONFLICT", "Version conflict"),
        );
      });
      const sqlite = await createSqliteBoard();
      try {
        const env = { env: sqlite.home.env };
        const card = await runAddCommand({ title: "Conditional", pathOptions: env });
        const edited = await runEditCommand({ cardKey: card.card.key, description: "New", expectedVersion: card.card.version, pathOptions: env });
        assert.ok(!edited.warnings.some((w) => w.code === "BEST_EFFORT_CONFLICT_CHECK"));
        await assert.rejects(
          () => runEditCommand({ cardKey: card.card.key, description: "Old", expectedVersion: card.card.version, pathOptions: env }),
          rejectsWith("CONFLICT"),
        );
      } finally {
        await sqlite.cleanup();
      }
    });

    it("AC-05 / AC-07 / AC-08 / AC-09: keeps fallback hints, preserves prose and links, and protects a damaged block", async () => {
      await withBoard(async (board) => {
        const env = { env: board.home.env };
        const card = await runAddCommand({ title: "Hints", description: "Human prose https://example.com/a", effortHint: "high", pathOptions: env });
        await runCli(["link", card.card.key, "https://example.com/spec", "--kind", "spec"], board.home);
        await runEditCommand({ cardKey: card.card.key, title: "Hints v2", description: "Edited prose", pathOptions: env });
        const kept = await runShowCommand({ cardKey: card.card.key, pathOptions: env });
        assert.equal(kept.card.effortHint, "high");
        assert.equal(kept.card.description, "Edited prose");
        assert.equal(kept.card.links[0]?.url, "https://example.com/spec");

        const id = taskId(card.card.key);
        const raw = (await v.api("GET", `/tasks/${id}`, undefined, v.adminToken)).json as Record<string, unknown>;
        const damaged = `${String(raw["description"]).split("```faber-board")[0] ?? ""}\`\`\`faber-board\n{"effort": \n\`\`\``;
        await v.api("POST", `/tasks/${id}`, { ...raw, description: damaged }, v.adminToken);

        const warned = await runShowCommand({ cardKey: card.card.key, pathOptions: env });
        assert.ok((warned.card.providerWarnings ?? []).some((w) => w.code === "FALLBACK_METADATA_IGNORED"));
        assert.equal(warned.card.effortHint, null);
        await assert.rejects(
          () => runEditCommand({ cardKey: card.card.key, effortHint: "low", pathOptions: env }),
          rejectsWith("CONFLICT", "damaged"),
        );
        await runEditCommand({ cardKey: card.card.key, description: "Prose only", pathOptions: env });
        const after = (await v.api("GET", `/tasks/${id}`, undefined, v.adminToken)).json as { description: string };
        assert.ok(after.description.startsWith("<p>Prose only</p>"));
        assert.ok(after.description.endsWith('```faber-board\n{"effort": \n```'), "the damaged block stays verbatim");
        await runCommentCommand({ cardKey: card.card.key, body: "still writable", pathOptions: env });
      });
    });

    it("rejects keys from another board without searching elsewhere", async () => {
      await withBoard(async (board) => {
        await assert.rejects(
          () => runShowCommand({ cardKey: "OTHER-1", pathOptions: { env: board.home.env } }),
          rejectsWith("NOT_FOUND", "does not belong to the active Vikunja board"),
        );
      });
    });
  },
);
