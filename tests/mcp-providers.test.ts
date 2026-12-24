import * as assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { ShowCardResult } from "../src/domain/types.js";
import { createSqliteBoard, createVikunjaBoard, runCli, type BoardUnderTest } from "./helpers/boards.js";
import type { FakeGitHub } from "./helpers/fake-github.js";
import { createFakeGitHubBoard, startFakeGitHub } from "./helpers/github.js";
import { McpTestClient } from "./helpers/mcp-client.js";
import { resolveVikunjaArchive, startDisposableVikunja, type DisposableVikunja } from "./helpers/vikunja.js";

/**
 * KPI-04 / AC-58 / AC-104 on every provider: a task captured with the CLI is
 * resumed by key from fresh MCP sessions, updated and completed, and a fresh CLI
 * session sees the result.
 */

const archive = resolveVikunjaArchive();

async function session<T>(board: BoardUnderTest, fn: (client: McpTestClient) => Promise<T>): Promise<T> {
  const client = await McpTestClient.start(["--access", "write"], board.home.env);
  try {
    const result = await fn(client);
    for (const line of client.stdoutLines) assert.equal((JSON.parse(line) as { jsonrpc: string }).jsonrpc, "2.0");
    return result;
  } finally {
    assert.equal(await client.close(), 0, client.stderr);
  }
}

function scenario(label: string, create: () => Promise<BoardUnderTest>): void {
  it(`${label}: CLI capture and checkpoint, resume over fresh MCP sessions, completion seen by a fresh CLI`, async () => {
    const board = await create();
    try {
      const added = await runCli(["add", "Cross-client task", "--json"], board.home);
      assert.equal(added.exitCode, 0, added.stderr);
      const key = (JSON.parse(added.stdout) as { card: { key: string } }).card.key;
      assert.equal((await runCli(["move", key, "in_progress"], board.home)).exitCode, 0);
      const cp = await runCli(
        ["comment", key, "--checkpoint", "--done", "Wrote the parser.", "--check", "passed:npm test", "--remaining", "Wire it up.",
          "--next", "Connect the parser to the CLI.", "--code", "remote", "--branch", "feat/parser",
          "--revision", "0123456789abcdef0123456789abcdef01234567", "--remote-ref", "origin/feat/parser"],
        board.home,
      );
      assert.equal(cp.exitCode, 0, cp.stderr);

      // AC-58: a fresh MCP session sees the CLI handoff.
      await session(board, async (client) => {
        const shown = await client.call("board_show", { key });
        assert.equal(shown.isError, false, JSON.stringify(shown.structuredContent));
        const latest = (shown.structuredContent as unknown as ShowCardResult).card.handoff.latest;
        assert.ok(latest !== null);
        assert.equal(latest.author, board.identity);
        assert.deepEqual(latest.code, {
          availability: "remote",
          branch: "feat/parser",
          revision: "0123456789abcdef0123456789abcdef01234567",
          remoteRef: "origin/feat/parser",
        });
        assert.equal(latest.nextAction, "Connect the parser to the CLI.");
      });

      // AC-104: another fresh session records evidence and finishes the task.
      await session(board, async (client) => {
        assert.equal((await client.call("board_comment", { key, body: "Parser connected.", agentModel: "Test" })).isError, false);
        assert.equal((await client.call("board_link", { key, url: "https://example.com/pull/7", kind: "pr" })).isError, false);
        const done = await client.call("board_move", { key, stage: "done" });
        assert.equal(done.isError, false, JSON.stringify(done.structuredContent));
      });

      const final = JSON.parse((await runCli(["show", key, "--json"], board.home)).stdout) as ShowCardResult;
      assert.equal(final.card.stage, "done");
      assert.ok(final.card.links.some((l) => l.url === "https://example.com/pull/7"));
    } finally {
      await board.cleanup();
    }
  });
}

describe("Cross-client handoff over MCP on every provider (KPI-04)", () => {
  scenario("sqlite", createSqliteBoard);

  describe("github", () => {
    let github: FakeGitHub;
    before(async () => {
      github = await startFakeGitHub();
    });
    after(() => github.stop());
    scenario("github", () => createFakeGitHubBoard(github));

    it("GH-101: a GitHub board has the same tools as a SQLite board", async () => {
      const boards = [await createSqliteBoard(), await createFakeGitHubBoard(github)];
      try {
        const [sqlite, remote] = await Promise.all(boards.map((board) => session(board, (client) => client.listTools())));
        assert.ok(sqlite!.length > 0);
        assert.deepEqual(remote, sqlite);
      } finally {
        await Promise.all(boards.map((board) => board.cleanup()));
      }
    });
  });

  describe("vikunja", { skip: archive === null ? "pinned Vikunja archive not found (set FABER_BOARD_VIKUNJA_ARCHIVE)" : false }, () => {
    let vikunja: DisposableVikunja | null = null;
    before(async () => {
      if (archive !== null) vikunja = await startDisposableVikunja(archive);
    });
    after(async () => {
      if (vikunja !== null) await vikunja.stop();
    });
    scenario("vikunja", async () => {
      assert.ok(vikunja !== null);
      return createVikunjaBoard(vikunja);
    });
  });
});
