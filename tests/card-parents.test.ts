import * as assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { runAddCommand, runEditCommand, runShowCommand } from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { MAX_CARDS_ABOVE_PARENT } from "../src/domain/parents.js";
import { createSqliteBoard, runCli, type BoardUnderTest } from "./helpers/boards.js";
import { McpTestClient } from "./helpers/mcp-client.js";
import { withBoard, type Board } from "./helpers/stand-in-vikunja.js";

/** Card parents (FR-09): limits, competing changes and relations made outside Board. */

function rejectsWith(code: string, ...fragments: string[]): (err: unknown) => boolean {
  return (err: unknown) => isBoardError(err) && err.code === code && fragments.every((text) => err.message.includes(text));
}

async function withDatabase(board: BoardUnderTest, run: (db: DatabaseSync) => void): Promise<void> {
  const config = await loadBoardConfig(resolveBoardPaths({ env: board.home.env }).configFile);
  const db = new DatabaseSync(config!.profiles[config!.activeProfile]!.databasePath!);
  try {
    run(db);
  } finally {
    db.close();
  }
}

/** Copy a stored card many times; the parent of each copy is given by its number. */
function copyCards(db: DatabaseSync, key: string, count: number, parentOf: (index: number) => string | null): void {
  const source = db.prepare("SELECT * FROM cards WHERE key = ?").get(key) as Record<string, string | number | null>;
  const columns = Object.keys(source);
  const insert = db.prepare(`INSERT INTO cards (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
  for (let index = 1; index <= count; index += 1) {
    insert.run(...columns.map((name) => (name === "key" ? `${key}00${index}` : name === "parent_key" ? parentOf(index) : source[name]!)));
  }
}

describe("Card parents on Local SQLite (FR-09)", () => {
  it("AC-285, AC-307: accepts 200 cards above the parent and refuses 201", async () => {
    const board = await createSqliteBoard();
    try {
      const pathOptions = { env: board.home.env };
      const base = (await runAddCommand({ title: "Base", pathOptions })).card.key;
      const card = (await runAddCommand({ title: "Card", pathOptions })).card.key;
      // Copy 1 is the top; copy n has n - 1 cards above it.
      await withDatabase(board, (db) => copyCards(db, base, MAX_CARDS_ABOVE_PARENT + 2, (n) => (n === 1 ? null : `${base}00${n - 1}`)));

      const allowed = `${base}00${MAX_CARDS_ABOVE_PARENT + 1}`;
      assert.equal((await runEditCommand({ cardKey: card, parentKey: allowed, pathOptions })).card.parentKey, allowed);
      await assert.rejects(
        () => runEditCommand({ cardKey: card, parentKey: `${base}00${MAX_CARDS_ABOVE_PARENT + 2}`, pathOptions }),
        rejectsWith("CONFLICT", "Could not rule out a cycle"),
      );
      assert.equal((await runShowCommand({ cardKey: card, pathOptions })).card.parentKey, allowed);
    } finally {
      await board.cleanup();
    }
  });

  it("AC-296: saves only one of two opposite parent changes", async () => {
    const board = await createSqliteBoard();
    try {
      const pathOptions = { env: board.home.env };
      for (let round = 0; round < 3; round += 1) {
        const a = (await runAddCommand({ title: "A", pathOptions })).card.key;
        const b = (await runAddCommand({ title: "B", pathOptions })).card.key;
        const results = await Promise.all([
          runCli(["edit", b, "--parent", a], board.home),
          runCli(["edit", a, "--parent", b], board.home),
        ]);
        assert.equal(results.filter((result) => result.exitCode === 0).length, 1);
        const parents = await Promise.all([a, b].map(async (cardKey) => (await runShowCommand({ cardKey, pathOptions })).card.parentKey));
        assert.equal(parents.filter((parent) => parent !== null).length, 1);
      }
    } finally {
      await board.cleanup();
    }
  });

  it("AC-309: shows no ratio when there are more children than Board lists", async () => {
    const board = await createSqliteBoard();
    try {
      const pathOptions = { env: board.home.env };
      const parent = (await runAddCommand({ title: "Parent", pathOptions })).card.key;
      const child = (await runAddCommand({ title: "Child", pathOptions })).card.key;
      await withDatabase(board, (db) => copyCards(db, child, 201, () => parent));
      const { card } = await runShowCommand({ cardKey: parent, pathOptions });
      assert.equal(card.epicProgress?.summary, null);
      assert.equal(card.epicProgress?.listComplete, false);
    } finally {
      await board.cleanup();
    }
  });
});

describe("Card parents on Vikunja relations made outside Board (FR-09)", () => {
  /** A board with the tasks WORK-1 to WORK-n. */
  const withTasks = (count: number, run: (board: Board) => Promise<void>) =>
    withBoard("", async (board) => {
      while (board.tasks.length < count) board.addTask();
      await run(board);
    });
  const setParent = (board: Board, card: number, parent: number | null) =>
    runEditCommand({ cardKey: `WORK-${card}`, parentKey: parent === null ? null : `WORK-${parent}`, pathOptions: board.pathOptions });
  const show = async (board: Board, card: number) => (await runShowCommand({ cardKey: `WORK-${card}`, pathOptions: board.pathOptions })).card;
  const parentsOf = (board: Board, card: number) =>
    ((board.tasks[card - 1]!["related_tasks"] as Record<string, { id: number }[]> | undefined)?.["parenttask"] ?? []).map(({ id }) => id);

  it("AC-285, AC-307: accepts 200 different cards above the parent and refuses 201", async () => {
    await withTasks(MAX_CARDS_ABOVE_PARENT + 3, async (board) => {
      for (let id = 3; id <= MAX_CARDS_ABOVE_PARENT + 3; id += 1) board.relate(id, id - 1);
      board.relate(5, 2); // A second way to a card that is already counted.
      await setParent(board, 1, MAX_CARDS_ABOVE_PARENT + 2);
      assert.deepEqual(parentsOf(board, 1), [MAX_CARDS_ABOVE_PARENT + 2]);
      await assert.rejects(() => setParent(board, 1, MAX_CARDS_ABOVE_PARENT + 3), rejectsWith("CONFLICT", "Could not rule out a cycle"));
      assert.deepEqual(parentsOf(board, 1), [MAX_CARDS_ABOVE_PARENT + 2]);
    });
  });

  it("AC-286: refuses a parent when a card above it cannot be read", async () => {
    await withTasks(3, async (board) => {
      board.relate(2, 3);
      board.hooks.before = (request) => (request === "GET /api/v1/tasks/3" ? 403 : undefined);
      await assert.rejects(() => setParent(board, 1, 2), rejectsWith("CONFLICT", "Could not rule out a cycle", "WORK-3"));
      assert.deepEqual(board.writes, []);
    });
  });

  it("AC-287: follows every parent of a card", async () => {
    await withTasks(3, async (board) => {
      board.relate(2, 3);
      board.relate(2, 1);
      await assert.rejects(() => setParent(board, 1, 2), rejectsWith("CONFLICT", "WORK-1", "WORK-2"));
      assert.deepEqual(board.writes, []);
    });
  });

  it("AC-292, AC-300: shows a cycle and lets the user remove a parent", async () => {
    await withTasks(2, async (board) => {
      board.relate(1, 2);
      board.relate(2, 1);
      assert.equal((await show(board, 1)).parentKey, "WORK-2");
      await setParent(board, 1, null);
      assert.deepEqual([parentsOf(board, 1), parentsOf(board, 2)], [[], [1]]);
    });
  });

  it("AC-299: accepts a parent below a cycle that does not include the card", async () => {
    await withTasks(3, async (board) => {
      board.relate(1, 2);
      board.relate(2, 1);
      assert.equal((await setParent(board, 3, 1)).card.parentKey, "WORK-1");
    });
  });

  it("AC-294: reports a parent change that was saved in part", async () => {
    await withTasks(3, async (board) => {
      board.relate(1, 2);
      board.hooks.before = (request) => (request === "PUT /api/v1/tasks/1/relations" ? 500 : undefined);
      await assert.rejects(() => setParent(board, 1, 3), rejectsWith("WRITE_UNCERTAIN", "WORK-2 was removed", "WORK-3", "Read WORK-1 before retrying"));
      assert.deepEqual(parentsOf(board, 1), []);
    });
  });

  it("AC-295: reports a second parent that appeared during an edit or an add", async () => {
    await withTasks(3, async (board) => {
      const addRival = (card: number) => {
        board.hooks.before = (request) => {
          if (request === `PUT /api/v1/tasks/${card}/relations`) board.relate(card, 3);
          return undefined;
        };
      };
      addRival(1);
      await assert.rejects(() => setParent(board, 1, 2), rejectsWith("CONFLICT", "WORK-2", "WORK-3"));
      addRival(4);
      await assert.rejects(
        () => runAddCommand({ title: "New", parentKey: "WORK-2", pathOptions: board.pathOptions }),
        rejectsWith("CONFLICT", "WORK-4", "WORK-2", "WORK-3"),
      );
    });
  });

  it("AC-297, AC-298, AC-314, AC-315: warns about several parents, keeps them and still edits other fields", async () => {
    await withTasks(4, async (board) => {
      board.relate(1, 2);
      board.relate(1, 3);
      const card = await show(board, 1);
      assert.equal(card.parentKey, "WORK-2");
      const warning = card.providerWarnings?.find(({ code }) => code === "MULTIPLE_PARENTS");
      assert.match(warning?.message ?? "", /WORK-2, WORK-3/);

      await assert.rejects(() => setParent(board, 1, 4), rejectsWith("CONFLICT", "several parents"));
      await assert.rejects(() => setParent(board, 1, null), rejectsWith("CONFLICT", "several parents"));
      assert.deepEqual(board.writes, []);

      await runEditCommand({ cardKey: "WORK-1", title: "Renamed", pathOptions: board.pathOptions });
      assert.equal(board.tasks[0]!.title, "Renamed");
      assert.deepEqual(parentsOf(board, 1), [2, 3]);
    });
  });

  it("AC-306: shows a card whose parent cannot be read, with a warning", async () => {
    await withTasks(2, async (board) => {
      board.relate(1, 2);
      board.hooks.before = (request) => (request === "GET /api/v1/tasks/2" ? 403 : undefined);
      const { parentPlan } = await show(board, 1);
      assert.ok(parentPlan?.status === "unavailable");
      assert.match(parentPlan.warning, /Parent "WORK-2" could not be read/);
    });
  });
});

describe("Texts about parents (FR-09)", () => {
  it("AC-293: the command help describes a parent as any card", async () => {
    const board = await createSqliteBoard();
    try {
      for (const command of [[], ["add"], ["edit"], ["list"]]) {
        const { stdout } = await runCli([...command, "--help"], board.home);
        assert.ok(stdout.length > 0);
        assert.doesNotMatch(stdout, /epic-key|parent epic|epic of|of one epic/i, command.join(" "));
      }
      assert.match((await runCli(["edit", "--help"], board.home)).stdout, /--parent <card-key>/);
    } finally {
      await board.cleanup();
    }
  });

  it("AC-312: the MCP tool descriptions describe a parent as any card", async () => {
    const board = await createSqliteBoard();
    const mcp = await McpTestClient.start([], board.home.env);
    try {
      const text = JSON.stringify(await mcp.listTools());
      assert.doesNotMatch(text, /parent epic|epic key|epic plan/i);
      assert.match(text, /Any card of the same project can be its parent/);
    } finally {
      await mcp.close();
      await board.cleanup();
    }
  });
});
