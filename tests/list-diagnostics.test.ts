import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { runVikunjaConnectCommand } from "../src/commands/connect-vikunja.js";
import { runDoctorCommand } from "../src/commands/doctor.js";
import { runInitCommand } from "../src/commands/init.js";
import {
  formatListHuman,
  formatShowHuman,
  runAddCommand,
  runListCommand,
  runShowCommand,
} from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig, saveBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { callTool } from "../src/mcp/tools.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve("dist/cli.js");

async function withSqlite(run: (home: DisposableHome) => Promise<void>): Promise<void> {
  const home = await createDisposableHome();
  try {
    await runInitCommand({ profileName: "dev", access: "write", projectKey: "WORK", pathOptions: { env: home.env } });
    await run(home);
  } finally {
    await home.cleanup();
  }
}

const invalidArgument = (error: unknown) => isBoardError(error) && error.code === "INVALID_ARGUMENT";

/** Drop a stage from the saved mapping, which leaves its column unmapped. */
async function unmapStage(home: DisposableHome, stage: "ready"): Promise<void> {
  const { configFile } = resolveBoardPaths({ env: home.env });
  const config = await loadBoardConfig(configFile);
  const profile = config?.profiles["dev"];
  assert.ok(config && profile);
  const stageMapping = { ...profile.stageMapping };
  delete stageMapping[stage];
  await saveBoardConfig(configFile, { ...config, profiles: { ...config.profiles, dev: { ...profile, stageMapping } } });
}

describe("List paging, unmapped columns and diagnostics (FR-01, FR-03, FR-04)", () => {
  it("AC-216, AC-217, AC-218, AC-219: a cut-off list says so and the offset reaches the rest", async () => {
    await withSqlite(async (home) => {
      const pathOptions = { env: home.env };
      for (let i = 0; i < 60; i += 1) {
        await runAddCommand({ pathOptions, title: `Card ${i}`, ...(i < 10 ? { labels: ["few"] } : {}) });
      }

      const first = await runListCommand({ pathOptions });
      assert.deepEqual([first.cards.length, first.total, first.nextOffset], [50, 60, 50]);
      assert.match(formatListHuman(first), /Showing 1–50 of 60 cards\. More: --offset 50/);

      const rest = await runListCommand({ pathOptions, offset: 50 });
      assert.deepEqual([rest.cards.length, rest.nextOffset], [10, null]);
      assert.equal(new Set([...first.cards, ...rest.cards].map((card) => card.key)).size, 60);

      const few = await runListCommand({ pathOptions, label: "few" });
      assert.deepEqual([few.total, few.nextOffset], [10, null]);
      assert.match(formatListHuman(few), /\n10 cards\.$/);
      assert.doesNotMatch(formatListHuman(few), /Showing|--offset/);

      const fromCli = JSON.parse(
        (await execFileAsync(process.execPath, [CLI_ENTRY, "list", "--offset", "50", "--json"], { env: home.env })).stdout,
      ) as { offset: number; cards: { key: string }[] };
      const fromMcp = (await callTool("board_list", { offset: first.nextOffset }, { pathOptions })) as typeof fromCli;
      for (const page of [fromCli, fromMcp]) {
        assert.equal(page.offset, 50);
        assert.deepEqual(page.cards.map((card) => card.key), rest.cards.map((card) => card.key));
      }

      const past = await runListCommand({ pathOptions, offset: 70 });
      assert.match(formatListHuman(past), /No cards at offset 70; 60 match\./);

      await assert.rejects(runListCommand({ pathOptions, offset: -1 }), invalidArgument);
      await assert.rejects(runListCommand({ pathOptions, offset: 1.5 }), invalidArgument);
    });
  });

  it("AC-220, AC-221, AC-222: unmapped columns can be listed and are named, but are never a destination", async () => {
    await withSqlite(async (home) => {
      const pathOptions = { env: home.env };
      const mapped = await runAddCommand({ pathOptions, title: "Mapped" });
      const other = await runAddCommand({ pathOptions, title: "Unmapped", stage: "ready" });
      await unmapStage(home, "ready");

      const listed = (await callTool("board_list", { stage: "unmapped" }, { pathOptions })) as {
        cards: { key: string; stage: string | null; nativeColumn: string }[];
        total: number;
      };
      assert.deepEqual(listed.cards.map((card) => [card.key, card.stage]), [[other.card.key, null]]);
      assert.ok(listed.cards[0]!.nativeColumn.length > 0);
      assert.equal(listed.total, 1);

      await assert.rejects(
        callTool("board_move", { key: mapped.card.key, stage: "unmapped" }, { pathOptions, access: "write" }),
        invalidArgument,
      );
      await assert.rejects(callTool("board_add", { title: "No", stage: "unmapped", agentModel: "Test" }, { pathOptions }), invalidArgument);
      await assert.rejects(
        execFileAsync(process.execPath, [CLI_ENTRY, "move", mapped.card.key, "unmapped"], { env: home.env }),
      );
      assert.equal((await runShowCommand({ pathOptions, cardKey: mapped.card.key })).card.stage, "backlog");
      assert.equal((await runListCommand({ pathOptions })).total, 2);

      const doctor = await runDoctorCommand({ pathOptions });
      assert.match(doctor.checks.find((check) => check.id === "unmapped_columns")?.message ?? "", /\(1 cards\)/);
    });
  });

  it("AC-222: doctor counts only the profile's project in a shared database", async () => {
    await withSqlite(async (home) => {
      const pathOptions = { env: home.env };
      await runAddCommand({ pathOptions, title: "Mine", stage: "ready" });
      await runInitCommand({ profileName: "other", access: "write", projectKey: "OTHER", pathOptions });
      await runAddCommand({ pathOptions, profileName: "other", title: "Theirs", stage: "ready" });
      await unmapStage(home, "ready");
      const report = await runDoctorCommand({ pathOptions, profileName: "dev" });
      const message = report.checks.find((check) => check.id === "unmapped_columns")?.message ?? "";
      assert.match(message, /\(1 cards\)/);
      assert.match(message, /--stage unmapped --profile dev/);
    });
  });

  it("AC-224: doctor says that write permission was not tested", async () => {
    await withSqlite(async (home) => {
      const report = await runDoctorCommand({ pathOptions: { env: home.env } });
      assert.match(
        report.checks.find((check) => check.id === "credentials")?.message ?? "",
        /profile access: write; the provider's write permission was not tested/,
      );
    });
  });

  it("AC-226, AC-227: each command shows its own help, and general help lists the list filters", async () => {
    const home = await createDisposableHome();
    try {
      const run = async (...args: string[]) =>
        (await execFileAsync(process.execPath, [CLI_ENTRY, ...args], { env: home.env })).stdout;
      assert.match(await run("list", "--help"), /^Usage: faber-board list \[options\][\s\S]*--offset <n>/);
      for (const command of ["doctor", "show", "add", "edit", "move", "comment", "needs", "link", "transfer", "mcp"]) {
        assert.match(await run(command, "-h"), new RegExp(`^Usage: faber-board ${command}\\b`), command);
      }
      const general = await run("--help");
      for (const flag of ["--stage", "--active", "--label", "--limit", "--offset"]) assert.ok(general.includes(flag), flag);
      assert.equal(await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile), null);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-222, AC-224, AC-225: a Vikunja card without a priority is unset and doctor only reads", async () => {
    const methods: string[] = [];
    const task = (id: number, priority: number) => ({
      id, project_id: 1, title: `Task ${id}`, description: "", priority, done: false,
      created: "2026-12-01T00:00:00Z", updated: `2026-12-0${id}T00:00:00Z`,
    });
    const columns = [
      { id: 10, title: "To-Do", count: 2, tasks: [task(1, 0), task(2, 3)] },
      { id: 11, title: "Done", count: 0, tasks: [] },
      { id: 12, title: "Parking", count: 1, tasks: [task(3, 5)] },
      { id: 13, title: "Empty", count: 0, tasks: [] },
    ];
    const view = { id: 2, title: "Kanban", view_kind: "kanban", done_bucket_id: 11 };
    const project = { id: 1, title: "Work", identifier: "WORK" };
    const server = http.createServer((request, response) => {
      methods.push(request.method ?? "");
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      const routes: Record<string, unknown> = {
        "/api/v1/user": { id: 1, username: "owner" },
        "/api/v1/projects": [project],
        "/api/v1/projects/1": project,
        "/api/v1/projects/1/views": [view],
        "/api/v1/projects/1/views/2": view,
        "/api/v1/projects/1/views/2/buckets": columns.map(({ id, title }) => ({ id, title })),
        "/api/v1/projects/1/views/2/tasks": columns,
        "/api/v1/tasks/1": task(1, 0),
        "/api/v1/tasks/1/comments": [],
      };
      response.writeHead(pathname in routes ? 200 : 404, { "content-type": "application/json" });
      response.end(JSON.stringify(routes[pathname] ?? {}));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const home = await createDisposableHome();
    try {
      const pathOptions = { env: home.env };
      await runVikunjaConnectCommand({
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, readToken: async () => "token",
        project: "1", viewId: 2, profileName: "vikunja", projectKey: "WORK", access: "write",
        mappings: { backlog: "10" }, pathOptions,
      });

      const all = await runListCommand({ pathOptions });
      assert.deepEqual(all.cards.map((card) => [card.key, card.priority]), [["WORK-3", 5], ["WORK-2", 3], ["WORK-1", null]]);
      assert.match(formatListHuman(all), /WORK-1 {2}\[backlog\] {2}p- /);
      const shown = await runShowCommand({ pathOptions, cardKey: "WORK-1" });
      assert.match(formatShowHuman(shown), /Priority: {4}unset/);
      assert.deepEqual((await runListCommand({ pathOptions, priority: 3 })).cards.map((card) => card.key), ["WORK-2"]);
      const second = await runListCommand({ pathOptions, limit: 2, offset: 2 });
      assert.deepEqual([second.cards.map((card) => card.key), second.total, second.nextOffset], [["WORK-1"], 3, null]);
      assert.deepEqual((await runListCommand({ pathOptions, stage: "unmapped" })).cards.map((card) => card.key), ["WORK-3"]);

      const report = await runDoctorCommand({ pathOptions });
      const warning = report.checks.find((check) => check.id === "unmapped_columns");
      assert.equal(warning?.status, "warn");
      assert.match(warning.message, /Parking \(1 cards\)/);
      assert.doesNotMatch(warning.message, /Empty|To-Do/);
      assert.match(report.checks.find((check) => check.id === "credentials")?.message ?? "", /write permission was not tested/);
      assert.deepEqual([...new Set(methods)], ["GET"]);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await home.cleanup();
    }
  });
});
