import * as assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { runAddCommand, runListCommand, runNeedsCommand } from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import type { CardListRow } from "../src/domain/types.js";
import { TOOL_DEFINITIONS } from "../src/mcp/tools.js";
import { createSqliteBoard, runCli, type BoardUnderTest } from "./helpers/boards.js";
import { CREATED, withBoard } from "./helpers/stand-in-vikunja.js";

/** Short list rows (FR-04). Rows on both real providers are checked in the shared card suite. */

const MAX_ROW_LENGTH = 450;
const LONG = {
  title: "t".repeat(80),
  description: "d".repeat(5000),
  assignee: "a".repeat(14),
  labels: ["1", "2", "3"].map((digit) => "label".repeat(3).slice(0, 12) + digit),
};

async function updateCard(board: BoardUnderTest, assignment: string, ...values: string[]): Promise<void> {
  const config = await loadBoardConfig(resolveBoardPaths({ env: board.home.env }).configFile);
  const db = new DatabaseSync(config!.profiles["dev"]!.databasePath!);
  try {
    db.prepare(`UPDATE cards SET ${assignment} WHERE key = ?`).run(...values);
  } finally {
    db.close();
  }
}

/** The row holds every field of the AC-269 fixture and stays under the ceiling. */
function assertSmallFullRow(row: CardListRow | undefined): void {
  assert.ok(row !== undefined);
  assert.ok(row.key.length <= 9);
  assert.equal(row.title, LONG.title);
  assert.equal(row.assignee, LONG.assignee);
  assert.deepEqual(row.labels, LONG.labels);
  assert.ok(LONG.labels.every((label) => label.length === 13));
  assert.ok(row.stage !== null && row.parentKey !== undefined && row.dependencies?.length === 1);
  assert.ok(row.startDate !== undefined && row.dueDate !== undefined);
  assert.equal(row.providerWarnings, undefined);
  const size = JSON.stringify(row).length;
  assert.ok(size <= MAX_ROW_LENGTH, `a list row has ${size} characters, the ceiling is ${MAX_ROW_LENGTH}`);
}

describe("Short list rows (FR-04)", () => {
  it("AC-269: a full row of a long card stays small on SQLite", async () => {
    const board = await createSqliteBoard();
    try {
      const pathOptions = { env: board.home.env };
      const epic = await runAddCommand({ pathOptions, title: "Epic", type: "epic" });
      const blocker = await runAddCommand({ pathOptions, title: "Blocker" });
      const { card } = await runAddCommand({
        pathOptions, title: LONG.title, description: LONG.description, labels: LONG.labels,
        parentKey: epic.card.key, startDate: "2027-01-01", dueDate: "2027-01-15",
      });
      await runNeedsCommand({ pathOptions, cardKey: card.key, dependsOnKey: blocker.card.key, action: "add" });
      await updateCard(board, "assignee = ?", LONG.assignee, card.key);
      const { cards } = await runListCommand({ pathOptions });
      assertSmallFullRow(cards.find((row) => row.key === card.key));
    } finally {
      await board.cleanup();
    }
  });

  it("AC-269: a full row of a long card stays small on Vikunja", async () => {
    await withBoard(`<p>${LONG.description}</p>`, async ({ tasks, pathOptions }) => {
      Object.assign(tasks[0]!, {
        title: LONG.title,
        assignees: [{ id: 9, username: LONG.assignee }],
        labels: LONG.labels.map((title, index) => ({ id: index + 1, title })),
        related_tasks: { parenttask: [{ id: 2 }], blocked: [{ id: 3 }] },
        start_date: "2027-01-01T00:00:00Z",
        due_date: "2027-01-15T00:00:00Z",
      });
      assertSmallFullRow((await runListCommand({ pathOptions })).cards[0]);
    });
  });

  it("AC-267: empty fields are left out and an unset priority is null", async () => {
    await withBoard("", async ({ tasks, pathOptions }) => {
      tasks[0]!.priority = 0;
      assert.deepEqual((await runListCommand({ pathOptions })).cards, [
        { key: "WORK-1", title: "Task 1", type: "task", stage: "backlog", priority: null, updatedAt: CREATED },
      ]);
    });
  });

  it("AC-272: the board_list description points to board_show for the full card", () => {
    const list = TOOL_DEFINITIONS.find((definition) => definition.name === "board_list");
    assert.match(list?.description ?? "", /board_show returns the full card/);
  });

  it("AC-273: a completion conflict stays visible in the list", async () => {
    await withBoard("", async ({ tasks, pathOptions }) => {
      tasks[0]!["done"] = true;
      const [row] = (await runListCommand({ pathOptions })).cards;
      assert.deepEqual(row?.providerWarnings?.map((warning) => warning.code), ["COMPLETION_CONFLICT"]);
    });
  });

  it("AC-274: the text list shows the same lines as before", async () => {
    const board = await createSqliteBoard();
    try {
      const pathOptions = { env: board.home.env };
      const full = await runAddCommand({ pathOptions, title: "Full", labels: ["api", "cli"], priority: 2 });
      const plain = await runAddCommand({ pathOptions, title: "Plain" });
      const parked = await runAddCommand({ pathOptions, title: "Parked" });
      await updateCard(board, "assignee = ?", "dev-one", full.card.key);
      await updateCard(board, "native_column = ?", "Parking", parked.card.key);
      const text = (await runCli(["list"], board.home)).stdout.split("\n");
      for (const line of [
        `${full.card.key}  [backlog]  p2  Full owner=dev-one [api, cli]`,
        `${plain.card.key}  [backlog]  p3  Plain`,
        `${parked.card.key}  [unmapped(Parking)]  p3  Parked`,
      ]) assert.ok(text.includes(line), `${line}\n---\n${text.join("\n")}`);
    } finally {
      await board.cleanup();
    }
  });
});
