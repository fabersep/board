import * as assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { readAuditRecords } from "../src/audit/logger.js";
import { runListCommand, runShowCommand } from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import type { CardDetail, CommentMutationResult } from "../src/domain/types.js";
import { callTool } from "../src/mcp/tools.js";
import { createSqliteBoard, runCli, type BoardUnderTest } from "./helpers/boards.js";
import { McpTestClient } from "./helpers/mcp-client.js";
import { withBoard } from "./helpers/stand-in-vikunja.js";

/** Agent signature (FR-04, FR-07, AC-251 to AC-258) on SQLite and on a stand-in Vikunja. */

const OPUS = "Opus 5.6";
const CHECKPOINT = {
  completed: "Parser written.",
  checks: [{ name: "npm test", result: "passed" }],
  remaining: "Wire it up.",
  nextAction: "Connect the parser.",
  code: { availability: "none" },
};

async function databaseFile(env: NodeJS.ProcessEnv): Promise<string> {
  const config = await loadBoardConfig(resolveBoardPaths({ env }).configFile);
  return config!.profiles[config!.activeProfile]!.databasePath!;
}

interface Target {
  readonly env: NodeJS.ProcessEnv;
  readonly key: string;
  /** Put the card in progress under another account. */
  readonly takeAway: (account: string) => void;
  /** The text the provider keeps for the last comment. */
  readonly storedComment: () => string;
}

async function onSqlite(run: (target: Target) => Promise<void>): Promise<void> {
  const board: BoardUnderTest = await createSqliteBoard();
  try {
    const added = await runCli(["add", "Signed work", "--json"], board.home);
    assert.equal(added.exitCode, 0, added.stderr);
    const key = (JSON.parse(added.stdout) as { card: { key: string } }).card.key;
    const file = await databaseFile(board.home.env);
    const query = <T>(fn: (db: DatabaseSync) => T): T => {
      const db = new DatabaseSync(file);
      try { return fn(db); } finally { db.close(); }
    };
    await run({
      env: board.home.env,
      key,
      takeAway: (account) => query((db) => db.prepare("UPDATE cards SET assignee = ?, stage = 'in_progress', native_column = 'In Progress' WHERE key = ?").run(account, key)),
      storedComment: () => query((db) => (db.prepare("SELECT body FROM card_comments ORDER BY id DESC").get() as { body: string }).body),
    });
  } finally {
    await board.cleanup();
  }
}

async function onVikunja(run: (target: Target) => Promise<void>): Promise<void> {
  await withBoard("", async (board) => {
    await run({
      env: board.pathOptions.env,
      key: "WORK-1",
      takeAway: (account) => { board.tasks[0]!["assignees"] = [{ id: 9, username: account }]; board.inProgress(); },
      storedComment: () => board.comments[board.comments.length - 1]!.comment,
    });
  });
}

const context = (target: Target, clientName: string) => ({ pathOptions: { env: target.env }, clientName });
const show = async (target: Target, key = target.key): Promise<CardDetail> =>
  (await runShowCommand({ pathOptions: { env: target.env }, cardKey: key })).card;
const cli = (target: Target, args: string[], extraEnv: NodeJS.ProcessEnv = {}) =>
  runCli(args, { env: target.env } as BoardUnderTest["home"], extraEnv);

for (const [label, onProvider] of [["sqlite", onSqlite], ["vikunja", onVikunja]] as const) {
  describe(`Agent signature on ${label}`, () => {
    it("AC-251: a comment from a connected app carries app and model apart from the text", async () => {
      await onProvider(async (target) => {
        const client = await McpTestClient.start(["--access", "write"], target.env, "antigravity-client");
        try {
          const result = await client.call("board_comment", { key: target.key, body: "Done.\nSecond line.", agentModel: OPUS });
          assert.equal(result.isError, false, JSON.stringify(result.structuredContent));
          const written = (result.structuredContent as unknown as CommentMutationResult).comment;
          assert.equal(written.signature, `Antigravity · ${OPUS}`);
          assert.equal(written.body, "Done.\nSecond line.");
        } finally {
          await client.close();
        }
        const [comment] = (await show(target)).comments;
        assert.equal(comment?.signature, `Antigravity · ${OPUS}`);
        assert.equal(comment?.body, "Done.\nSecond line.");
        if (label === "vikunja") assert.match(target.storedComment(), /^<p>\u2063Antigravity · Opus 5\.6\u2063<\/p><p>Done\./);
      });
    });

    it("AC-252: the same model in two apps signs two checkpoints differently", async () => {
      await onProvider(async (target) => {
        for (const app of ["claude-code", "antigravity-client"]) {
          await callTool("board_comment", { key: target.key, checkpoint: CHECKPOINT, agentModel: OPUS }, context(target, app));
        }
        const card = await show(target);
        const expected = [`Claude Code · ${OPUS}`, `Antigravity · ${OPUS}`];
        assert.deepEqual(card.handoff.history.map((c) => c.signature), expected);
        assert.deepEqual(card.comments.map((c) => [c.kind, c.signature]), expected.map((s) => ["checkpoint", s]));
        assert.equal(card.handoff.latest?.nextAction, CHECKPOINT.nextAction);
        assert.equal(card.handoff.invalidCount, 0);
      });
    });

    it("AC-253: a comment or card without a model is refused before writing", async () => {
      await onProvider(async (target) => {
        const before = await show(target);
        const cardKeys = async () => (await runListCommand({ pathOptions: { env: target.env } })).cards.map((c) => c.key);
        const keysBefore = await cardKeys();
        const refused = (name: string, args: Record<string, unknown>) =>
          assert.rejects(callTool(name, args, context(target, "claude-code")), { code: "INVALID_ARGUMENT", message: /agentModel/ });
        for (const missing of [{}, { agentModel: "  " }]) {
          await refused("board_comment", { key: target.key, body: "No model.", ...missing });
          await refused("board_comment", { key: target.key, checkpoint: CHECKPOINT, ...missing });
          await refused("board_add", { title: "No model", ...missing });
        }
        await refused("board_comment", { key: target.key, body: "Long.", agentModel: "m".repeat(80) });
        assert.deepEqual(await show(target), before);
        assert.deepEqual(await cardKeys(), keysBefore);
      });
    });

    it("AC-254: a replaced description keeps the creator of the card", async () => {
      await onProvider(async (target) => {
        const added = await callTool(
          "board_add",
          { title: "Signed card", description: "First.", agentModel: "GPT-6" },
          context(target, "codex-mcp-client"),
        ) as { card: { key: string; creatorSignature: string | null; modelHint: string | null } };
        assert.equal(added.card.creatorSignature, "Codex · GPT-6");
        assert.equal(added.card.modelHint, null);
        await callTool("board_edit", { key: added.card.key, description: "Replaced.", model: "Haiku" }, context(target, "claude-code"));
        const card = await show(target, added.card.key);
        assert.equal(card.description, "Replaced.");
        assert.equal(card.creatorSignature, "Codex · GPT-6");
      });
    });

    it("AC-255: the CLI signs with the option or the environment variable", async () => {
      await onProvider(async (target) => {
        const env = { FABER_BOARD_AGENT: "Nightly script" };
        assert.equal((await cli(target, ["comment", target.key, "From the environment."], env)).exitCode, 0);
        assert.equal((await cli(target, ["comment", target.key, "From the option.", "--agent", "Codex · GPT-6"], env)).exitCode, 0);
        assert.deepEqual((await show(target)).comments.map((c) => c.signature), ["Nightly script", "Codex · GPT-6"]);
        const tooLong = await cli(target, ["comment", target.key, "No.", "--agent", "x".repeat(81)]);
        assert.notEqual(tooLong.exitCode, 0);
        assert.match(tooLong.stderr, /at most 80/);
        const blank = await cli(target, ["comment", target.key, "No.", "--agent", " "]);
        assert.notEqual(blank.exitCode, 0);
        assert.equal((await show(target)).comments.length, 2);
      });
    });

    it("AC-256: a person's comment has no signature, even when it looks like one", async () => {
      await onProvider(async (target) => {
        const body = "Antigravity · Opus 5.6\nsays hello";
        assert.equal((await cli(target, ["comment", target.key, body], { FABER_BOARD_AGENT: "" })).exitCode, 0);
        const [comment] = (await show(target)).comments;
        assert.equal(comment?.signature, null);
        assert.equal(comment?.body, body);
        assert.ok(!target.storedComment().includes("\u2063"));
      });
    });

    it("AC-257: a signature gives no right to another account's task", async () => {
      await onProvider(async (target) => {
        target.takeAway("another-account");
        const refused = await cli(target, ["comment", target.key, "Mine now.", "--agent", "another-account"]);
        assert.notEqual(refused.exitCode, 0);
        assert.match(refused.stderr, /another-account/);
        assert.equal((await show(target)).comments.length, 0);
      });
    });

    it("AC-258: intent and outcome hold the signature and no comment text", async () => {
      await onProvider(async (target) => {
        await callTool("board_comment", { key: target.key, body: "Secret plan text.", agentModel: OPUS }, context(target, "claude-code"));
        const records = (await readAuditRecords(resolveBoardPaths({ env: target.env }).auditLogFile))
          .filter((record) => record.operation === "comment");
        assert.deepEqual(records.map((r) => [r.kind, r.signature]), [["intent", `Claude Code · ${OPUS}`], ["outcome", `Claude Code · ${OPUS}`]]);
        assert.ok(!JSON.stringify(records).includes("Secret plan"));
      });
    });
  });
}

describe("Agent signature on an older SQLite database", () => {
  it("adds the signature columns and keeps the unsigned texts", async () => {
    await onSqlite(async (target) => {
      assert.equal((await cli(target, ["comment", target.key, "Written earlier."])).exitCode, 0);
      const db = new DatabaseSync(await databaseFile(target.env));
      db.exec("ALTER TABLE cards DROP COLUMN creator_signature; ALTER TABLE card_comments DROP COLUMN signature;");
      db.close();
      const earlier = await show(target);
      assert.equal(earlier.creatorSignature, null);
      assert.equal(earlier.comments[0]?.signature, null);
      const signed = await cli(target, ["comment", target.key, "Written now.", "--agent", "Codex · GPT-6"]);
      assert.equal(signed.exitCode, 0, signed.stderr);
      assert.deepEqual((await show(target)).comments.map((c) => c.signature), [null, "Codex · GPT-6"]);
    });
  });
});
