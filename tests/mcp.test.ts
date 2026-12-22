import * as assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import type { CheckpointDraft } from "../src/domain/checkpoint.js";
import type { ShowCardResult } from "../src/domain/types.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { CLI_ENTRY, McpTestClient } from "./helpers/mcp-client.js";

/** Local stdio MCP server and client registration (FR-03, FR-04, FR-05, FR-10, KPI-01, KPI-04). */

const execFileAsync = promisify(execFile);
const FIXTURE_PATH = path.resolve("tests/fixtures/mcp-handoff.json");
const EXPECTED_TOOLS = ["board_add", "board_comment", "board_edit", "board_link", "board_list", "board_move", "board_needs", "board_show"];

async function cli(home: DisposableHome, args: readonly string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], { cwd: home.rootDir, env: home.env });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? "", stderr: e.stderr ?? "", exitCode: typeof e.code === "number" ? e.code : 1 };
  }
}

async function withBoard(fn: (home: DisposableHome) => Promise<void>, identity = "dev-one"): Promise<void> {
  const home = await createDisposableHome();
  try {
    const init = await cli(home, ["init", "--profile", "dev", "--project", "MCP", "--identity", identity, "--access", "write", "--json"]);
    assert.equal(init.exitCode, 0, init.stderr);
    await fn(home);
  } finally {
    await home.cleanup();
  }
}

async function withServer<T>(home: DisposableHome, args: readonly string[], fn: (client: McpTestClient) => Promise<T>): Promise<T> {
  const client = await McpTestClient.start(args, home.env);
  try {
    return await fn(client);
  } finally {
    assert.equal(await client.close(), 0, client.stderr);
  }
}

function assertProtocolOnly(client: McpTestClient): void {
  assert.ok(client.stdoutLines.length > 0);
  for (const line of client.stdoutLines) {
    const message = JSON.parse(line) as Record<string, unknown>;
    assert.equal(message["jsonrpc"], "2.0", `non-protocol stdout line: ${line}`);
  }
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
  return args;
}

async function auditEntries(home: DisposableHome): Promise<Record<string, unknown>[]> {
  const raw = await fs.readFile(path.join(home.boardHome, "state", "audit.jsonl"), "utf8");
  return raw.split("\n").filter((l) => l.length > 0).map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe("Local stdio MCP server (FR-04, FR-05)", () => {
  it("AC-21: advertises exactly the eight card tools and no delete, transfer or setup tool under either access", async () => {
    await withBoard(async (home) => {
      for (const access of ["read", "write"]) {
        await withServer(home, ["--access", access], async (client) => {
          const tools = await client.listTools();
          assert.deepEqual(tools.map((t) => t.name).sort(), EXPECTED_TOOLS);
          for (const t of tools) {
            assert.doesNotMatch(t.name, /delete|remove|destroy|drop|purge|transfer|init|credential|token|provider|install|service/i);
            assert.equal(t.annotations?.["destructiveHint"], false);
            const props = Object.keys(((t as { inputSchema?: { properties?: object } }).inputSchema?.properties ?? {}) as object);
            for (const forbidden of ["profile", "access", "identity", "caller", "provider"]) {
              assert.ok(!props.includes(forbidden), `${t.name} must not accept ${forbidden}`);
            }
          }
        });
      }
    });
  });

  it("AC-15: standard output carries only JSON-RPC while diagnostics go to standard error", async () => {
    await withBoard(async (home) => {
      await cli(home, ["add", "Listed card"]);
      await withServer(home, ["--access", "read"], async (client) => {
        client.sendRaw("this is not json");
        client.notify("notifications/unknown");
        const unknown = await client.request("does/not/exist");
        assert.equal((unknown["error"] as { code: number }).code, -32601);
        const failing = await client.call("board_show", { key: "MCP-999" });
        assert.equal(failing.isError, true);
        const listed = await client.call("board_list", {});
        assert.equal(listed.isError, false);
        assert.equal((listed.structuredContent["cards"] as unknown[]).length, 1);
        assertProtocolOnly(client);
        assert.match(client.stderr, /\[faber-board mcp\] profile dev \(sqlite\), read access/);
      });
    });
  });

  it("FR-05: tool arguments cannot change board, identity or access, and denied writes match the CLI and are audited", async () => {
    await withBoard(async (home) => {
      const viaCli = await cli(home, ["add", "Denied", "--access", "read", "--json"]);
      assert.equal(viaCli.exitCode, 1);
      const cliError = (JSON.parse(viaCli.stderr) as { error: { code: string; message: string } }).error;

      await withServer(home, ["--access", "read"], async (client) => {
        const denied = await client.call("board_add", { agentModel: "Test", title: "Denied" });
        assert.equal(denied.isError, true);
        assert.deepEqual((denied.structuredContent as { error: unknown }).error, cliError, "same code and message as the CLI");

        const escalate = await client.call("board_add", { agentModel: "Test", title: "Escalate", access: "write" });
        assert.equal(escalate.isError, true);
        assert.match(JSON.stringify(escalate.structuredContent), /Unknown argument \\"access\\"/);
      });
      const listed = JSON.parse((await cli(home, ["list", "--json"])).stdout) as { cards: unknown[] };
      assert.equal(listed.cards.length, 0, "nothing was created");
      const denials = (await auditEntries(home)).filter((e) => JSON.stringify(e).includes("denied"));
      assert.ok(denials.length >= 2, "denied CLI and MCP attempts are both audited");
    });
  });

  it("AC-134: an existing MCP session refuses a change to its selected profile", async () => {
    await withBoard(async (home) => {
      assert.equal((await cli(home, ["init", "--profile", "reader", "--project", "READ"])).exitCode, 0);
      await withServer(home, [], async (client) => {
        const before = await client.call("board_add", { agentModel: "Test", title: "Denied" });
        assert.match(JSON.stringify(before.structuredContent), /ACCESS_DENIED/);
        assert.equal((await cli(home, ["init", "--profile", "dev"])).exitCode, 0);
        const after = await client.call("board_add", { agentModel: "Test", title: "Denied after switch" });
        assert.equal(after.isError, true);
        assert.match(JSON.stringify(after.structuredContent), /Restart the MCP session/);
      });
      for (const profile of ["reader", "dev"]) {
        const result = await cli(home, ["list", "--profile", profile, "--json"]);
        assert.equal(result.exitCode, 0, result.stderr);
        assert.deepEqual(JSON.parse(result.stdout).cards, []);
      }
    });
  });

  it("AC-58: a fresh MCP session returns the checkpoint saved through the CLI", async () => {
    const fixture = JSON.parse(await fs.readFile(FIXTURE_PATH, "utf8")) as {
      profile: { name: string; identity: string; projectKey: string };
      task: { title: string };
      checkpoint: CheckpointDraft;
      expectedLatestCheckpoint: Record<string, unknown>;
    };
    const home = await createDisposableHome();
    try {
      const p = fixture.profile;
      assert.equal((await cli(home, ["init", "--profile", p.name, "--project", p.projectKey, "--identity", p.identity, "--access", "write"])).exitCode, 0);
      const added = JSON.parse((await cli(home, ["add", fixture.task.title, "--json"])).stdout) as { card: { key: string } };
      const key = added.card.key;
      assert.equal((await cli(home, ["move", key, "in_progress"])).exitCode, 0);
      const saved = await cli(home, ["comment", key, ...checkpointArgs(fixture.checkpoint), "--json"]);
      assert.equal(saved.exitCode, 0, saved.stderr);

      await withServer(home, ["--access", "read"], async (client) => {
        const shown = await client.call("board_show", { key });
        assert.equal(shown.isError, false);
        const latest = (shown.structuredContent as unknown as ShowCardResult).card.handoff.latest;
        assert.ok(latest !== null);
        for (const [field, expected] of Object.entries(fixture.expectedLatestCheckpoint)) {
          assert.deepEqual((latest as unknown as Record<string, unknown>)[field], expected, `checkpoint field ${field}`);
        }
        assert.ok(!Number.isNaN(Date.parse(latest.createdAt)));
      });
    } finally {
      await home.cleanup();
    }
  });

  it("AC-104 / KPI-04: a task captured in the CLI is resumed, updated and completed over fresh MCP sessions", async () => {
    await withBoard(async (home) => {
      const added = JSON.parse((await cli(home, ["add", "Daily task", "--json"])).stdout) as { card: { key: string } };
      const key = added.card.key;

      // First session starts the work, then exits.
      await withServer(home, ["--access", "write"], async (client) => {
        const started = await client.call("board_move", { key, stage: "in_progress" });
        assert.equal(started.isError, false, JSON.stringify(started.structuredContent));
      });

      // A second, fresh session resumes by key, records evidence and finishes.
      await withServer(home, ["--access", "write"], async (client) => {
        const shown = await client.call("board_show", { key });
        assert.equal((shown.structuredContent as unknown as ShowCardResult).card.stage, "in_progress");
        assert.equal((await client.call("board_comment", { key, body: "Implemented and tested.", agentModel: "Test" })).isError, false);
        assert.equal((await client.call("board_link", { key, url: "https://example.com/pull/1", kind: "pr" })).isError, false);
        const cp = await client.call("board_comment", {
          key, agentModel: "Test",
          checkpoint: {
            completed: "Finished the daily task.",
            checks: [{ name: "npm test", result: "passed" }],
            remaining: "Nothing.",
            nextAction: "None; task complete.",
            code: { availability: "none" },
          },
        });
        assert.equal(cp.isError, false, JSON.stringify(cp.structuredContent));
        const done = await client.call("board_move", { key, stage: "done" });
        assert.equal(done.isError, false, JSON.stringify(done.structuredContent));
        assertProtocolOnly(client);
      });

      // A fresh CLI session shows the task as completed.
      const shown = JSON.parse((await cli(home, ["show", key, "--json"])).stdout) as ShowCardResult;
      assert.equal(shown.card.stage, "done");
      const ops = (await auditEntries(home)).filter((e) => e["cardKey"] === key || JSON.stringify(e).includes(key));
      assert.ok(ops.length > 0);
      for (const entry of ops) assert.ok(JSON.stringify(entry).includes("dev-one"), "MCP writes are audited under the profile identity");
    });
  });

  it("KPI-01: from a clean home, creating and listing the first local card takes well under three minutes", async () => {
    const home = await createDisposableHome();
    try {
      const startedAt = Date.now();
      assert.equal((await cli(home, ["init", "--access", "write"])).exitCode, 0);
      assert.equal((await cli(home, ["add", "First card"])).exitCode, 0);
      const listed = await cli(home, ["list"]);
      const elapsed = Date.now() - startedAt;
      assert.match(listed.stdout, /First card/);
      assert.ok(elapsed < 180_000, `took ${elapsed} ms`);
      process.stderr.write(`# KPI-01 time to first card (init + add + list): ${elapsed} ms\n`);
    } finally {
      await home.cleanup();
    }
  });
});

describe("MCP client registration (FR-03, AC-11, AC-12)", () => {
  const OTHER_CLAUDE = { theme: "dark", mcpServers: { other: { type: "stdio", command: "other-server", args: [] } } };
  const OTHER_CODEX = ['model = "some-model"', "", "[mcp_servers.other]", 'command = "other-server"', "args = []", ""].join("\n");
  const OTHER_AGY = { mcpServers: { other: { command: "other-server", args: [] } } };

  async function seedClients(home: DisposableHome): Promise<{ claude: string; codex: string; agy: string }> {
    const files = {
      claude: path.join(home.rootDir, ".claude.json"),
      codex: path.join(home.rootDir, ".codex", "config.toml"),
      agy: path.join(home.rootDir, ".gemini", "config", "mcp_config.json"),
    };
    await fs.mkdir(path.dirname(files.codex), { recursive: true });
    await fs.mkdir(path.dirname(files.agy), { recursive: true });
    await fs.writeFile(files.claude, `${JSON.stringify(OTHER_CLAUDE, null, 2)}\n`, { mode: 0o600 });
    await fs.writeFile(files.codex, OTHER_CODEX, { mode: 0o600 });
    await fs.writeFile(files.agy, `${JSON.stringify(OTHER_AGY, null, 2)}\n`, { mode: 0o644 });
    return files;
  }

  async function snapshot(files: Record<string, string>): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const [k, f] of Object.entries(files)) out[k] = await fs.readFile(f, "utf8");
    return out;
  }

  it("AC-12: setup preview lists the planned client change and writes nothing", async () => {
    const home = await createDisposableHome();
    try {
      const files = await seedClients(home);
      const before = await snapshot(files);
      const preview = await cli(home, ["init", "--preview", "--mcp-client", "codex"]);
      assert.equal(preview.exitCode, 0, preview.stderr);
      assert.match(preview.stdout, /MCP clients: +codex: would add Board to .*config\.toml/);
      assert.deepEqual(await snapshot(files), before);
      await assert.rejects(() => fs.access(home.boardHome), "no board files either");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-11: only the selected client receives a Board entry and unrelated settings are preserved", async () => {
    const home = await createDisposableHome();
    try {
      const files = await seedClients(home);
      const before = await snapshot(files);
      const init = await cli(home, ["init", "--access", "write", "--mcp-client", "codex"]);
      assert.equal(init.exitCode, 0, init.stderr);
      assert.match(init.stdout, /MCP clients: +codex: add Board to/);

      const after = await snapshot(files);
      assert.equal(after["claude"], before["claude"], "Claude Code untouched");
      assert.equal(after["agy"], before["agy"], "Antigravity untouched");
      const codex = after["codex"] ?? "";
      assert.ok(codex.startsWith(OTHER_CODEX.trimEnd()), "existing Codex settings kept in place");
      assert.match(codex, /\[mcp_servers\.faber-board\]\ncommand = ".+"\nargs = \[.*"mcp", "--profile", "local-sqlite", "--access", "write"\]/);
      assert.match(codex, /\[mcp_servers\.faber-board\.env\]\nFABER_BOARD_HOME = /);

      // Repeat registration updates Board's own entry without duplicating it.
      assert.equal((await cli(home, ["mcp", "register", "--client", "codex", "--access", "read"])).exitCode, 0);
      const again = await fs.readFile(files.codex ?? "", "utf8");
      assert.equal(again.match(/^\[mcp_servers\.faber-board\]$/gm)?.length, 1);
      assert.match(again, /"--access", "read"\]/);
      assert.match(again, /\[mcp_servers\.other\]/);
      if (process.platform !== "win32") {
        // POSIX permission bits do not exist on Windows.
        assert.equal((await fs.stat(files.codex ?? "")).mode & 0o777, 0o600, "file mode preserved");
      }
    } finally {
      await home.cleanup();
    }
  });

  it("registers a JSON client next to its other servers, and the entry starts a working server", async () => {
    const home = await createDisposableHome();
    try {
      const files = await seedClients(home);
      assert.equal((await cli(home, ["init", "--access", "write"])).exitCode, 0);
      const preview = await cli(home, ["mcp", "register", "--client", "antigravity", "--preview"]);
      assert.match(preview.stdout, /antigravity: would add Board to/);
      assert.equal(await fs.readFile(files.agy ?? "", "utf8"), `${JSON.stringify(OTHER_AGY, null, 2)}\n`);

      assert.equal((await cli(home, ["mcp", "register", "--client", "antigravity", "--client", "claude-code"])).exitCode, 0);
      const claude = JSON.parse(await fs.readFile(files.claude ?? "", "utf8")) as { theme: string; mcpServers: Record<string, { type?: string; command: string; args: string[]; env?: Record<string, string> }> };
      assert.equal(claude.theme, "dark");
      assert.deepEqual(Object.keys(claude.mcpServers).sort(), ["faber-board", "other"]);
      assert.equal(claude.mcpServers["faber-board"]?.type, "stdio");
      const agy = JSON.parse(await fs.readFile(files.agy ?? "", "utf8")) as typeof claude;
      assert.deepEqual(Object.keys(agy.mcpServers).sort(), ["faber-board", "other"]);
      assert.ok(!JSON.stringify(agy).includes("secret"), "no credentials in client files");

      // Launch exactly what the client would launch, with no inherited Board variables.
      const entry = agy.mcpServers["faber-board"];
      assert.ok(entry !== undefined);
      const env: NodeJS.ProcessEnv = { PATH: process.env["PATH"] ?? "", HOME: home.rootDir, ...entry.env };
      const proc = spawn(entry.command, entry.args, { env, stdio: ["pipe", "pipe", "pipe"] });
      const response = await new Promise<string>((resolve, reject) => {
        let out = "";
        proc.stdout.on("data", (c: Buffer) => {
          out += c.toString();
          if (out.includes("\n")) resolve(out);
        });
        proc.on("error", reject);
        proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })}\n`);
      });
      proc.stdin.end();
      assert.equal((JSON.parse(response) as { result: { serverInfo: { name: string } } }).result.serverInfo.name, "faber-board");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-136: preserves multiline Codex settings and refuses conflicting inline entries", async () => {
    const home = await createDisposableHome();
    try {
      const files = await seedClients(home);
      assert.equal((await cli(home, ["init"])).exitCode, 0);
      const register = () => cli(home, ["mcp", "register", "--client", "codex"]);
      const multiline = 'prompt = """\n[mcp_servers.faber-board]\nthis is text\n"""\nmodel = "test"\n';
      await fs.writeFile(files.codex, multiline);
      const added = await register();
      assert.equal(added.exitCode, 0, added.stderr);
      const withBoardEntry = await fs.readFile(files.codex, "utf8");
      assert.ok(withBoardEntry.startsWith(multiline));
      const ambiguous = await register();
      assert.equal(ambiguous.exitCode, 1);
      assert.equal(await fs.readFile(files.codex, "utf8"), withBoardEntry);

      const inline = '[mcp_servers]\nfaber-board = { command = "other" }\n';
      await fs.writeFile(files.codex, inline);
      const refused = await register();
      assert.equal(refused.exitCode, 1);
      assert.match(refused.stderr, /CONFIG_INVALID/);
      assert.equal(await fs.readFile(files.codex, "utf8"), inline);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-136: refuses a symlinked client config without changing the link or target", { skip: process.platform === "win32" }, async () => {
    const home = await createDisposableHome();
    try {
      const files = await seedClients(home);
      assert.equal((await cli(home, ["init"])).exitCode, 0);
      const target = path.join(home.rootDir, "client-target.json");
      await fs.rename(files.claude, target);
      const original = await fs.readFile(target, "utf8");
      await fs.symlink(target, files.claude);
      const result = await cli(home, ["mcp", "register", "--client", "claude-code"]);
      assert.equal(result.exitCode, 1);
      assert.equal(await fs.readlink(files.claude), target);
      assert.equal(await fs.readFile(target, "utf8"), original);
    } finally {
      await home.cleanup();
    }
  });

  it("leaves a client file it cannot parse unchanged", async () => {
    const home = await createDisposableHome();
    try {
      assert.equal((await cli(home, ["init"])).exitCode, 0);
      const file = path.join(home.rootDir, ".claude.json");
      await fs.writeFile(file, "{ not json", { mode: 0o600 });
      const res = await cli(home, ["mcp", "register", "--client", "claude-code"]);
      assert.equal(res.exitCode, 1);
      assert.match(res.stderr, /not valid JSON\. It was left unchanged/);
      assert.equal(await fs.readFile(file, "utf8"), "{ not json");
    } finally {
      await home.cleanup();
    }
  });
});
