import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { createSqliteProfile } from "../src/config/store.js";
import { BoardError } from "../src/domain/errors.js";
import type { BoardConfig } from "../src/domain/types.js";
import { resolveAccessProfile } from "../src/guard/access.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { CLI_ENTRY, McpTestClient } from "./helpers/mcp-client.js";

const execFileAsync = promisify(execFile);

async function cli(
  home: DisposableHome,
  args: readonly string[],
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: home.rootDir,
      env: { ...home.env, ...extraEnv },
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
      exitCode: typeof e.code === "number" ? e.code : 1,
    };
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

describe("Profile access ceiling (FR-05, AC-318–AC-322)", () => {
  it("AC-318 & AC-322: saved read profile caps --access write and FABER_BOARD_ACCESS=write, and still rejects invalid env", async () => {
    const home = await createDisposableHome();
    try {
      const config: BoardConfig = {
        schemaVersion: 1,
        activeProfile: "local-sqlite",
        profiles: {
          "local-sqlite": createSqliteProfile({
            databasePath: path.join(home.boardHome, "data", "board.sqlite"),
            access: "read",
          }),
        },
      };

      assert.equal(resolveAccessProfile(config, { access: "write", env: {} }).access, "read");
      assert.equal(
        resolveAccessProfile(config, { env: { FABER_BOARD_ACCESS: "write" } }).access,
        "read",
      );
      assert.throws(
        () => resolveAccessProfile(config, { env: { FABER_BOARD_ACCESS: "admin" } }),
        (err: unknown) => err instanceof BoardError && err.code === "INVALID_ARGUMENT",
      );

      const init = await cli(home, ["init", "--access", "read", "--json"]);
      assert.equal(init.exitCode, 0, init.stderr);

      const withFlag = await cli(home, ["add", "Blocked flag", "--access", "write", "--json"]);
      assert.equal(withFlag.exitCode, 1);
      const flagErr = JSON.parse(withFlag.stderr) as { error: { code: string; message: string } };
      assert.equal(flagErr.error.code, "ACCESS_DENIED");
      assert.match(flagErr.error.message, /faber-board init/);
      assert.match(flagErr.error.message, /restart/i);

      const withEnv = await cli(home, ["add", "Blocked env", "--json"], {
        FABER_BOARD_ACCESS: "write",
      });
      assert.equal(withEnv.exitCode, 1);
      const envErr = JSON.parse(withEnv.stderr) as { error: { code: string; message: string } };
      assert.equal(envErr.error.code, "ACCESS_DENIED");
      assert.match(envErr.error.message, /faber-board init/);

      const invalidEnv = await cli(home, ["list", "--json"], {
        FABER_BOARD_ACCESS: "admin",
      });
      assert.equal(invalidEnv.exitCode, 1);
      const invalidErr = JSON.parse(invalidEnv.stderr) as { error: { code: string } };
      assert.equal(invalidErr.error.code, "INVALID_ARGUMENT");

      const listed = JSON.parse((await cli(home, ["list", "--json"])).stdout) as {
        cards: unknown[];
      };
      assert.equal(listed.cards.length, 0);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-319: a fresh MCP session started from an older registered write entry is denied after the profile is changed to read", async () => {
    const home = await createDisposableHome();
    try {
      const codexFile = path.join(home.rootDir, ".codex", "config.toml");
      await fs.mkdir(path.dirname(codexFile), { recursive: true });
      await fs.writeFile(codexFile, 'model = "test"\n');

      assert.equal((await cli(home, ["init", "--access", "write", "--json"])).exitCode, 0);
      const reg = await cli(home, [
        "mcp",
        "register",
        "--client",
        "codex",
        "--access",
        "write",
      ]);
      assert.equal(reg.exitCode, 0, reg.stderr);
      const codexText = await fs.readFile(codexFile, "utf8");
      assert.match(codexText, /"--access",\s*"write"/);

      // Downgrade profile to read without rewriting the registered client entry.
      assert.equal((await cli(home, ["init", "--access", "read", "--json"])).exitCode, 0);
      assert.equal(await fs.readFile(codexFile, "utf8"), codexText);

      // Start a fresh MCP session with the stale write arguments from the client entry.
      const client = await McpTestClient.start(
        ["--profile", "local-sqlite", "--access", "write"],
        home.env,
      );
      try {
        const denied = await client.call("board_add", {
          agentModel: "Test",
          title: "Should not be created",
        });
        assert.equal(denied.isError, true);
        const body = denied.structuredContent as { error: { code: string; message: string } };
        assert.equal(body.error.code, "ACCESS_DENIED");
        assert.match(body.error.message, /faber-board init/);
        assert.match(body.error.message, /restart/i);
      } finally {
        assert.equal(await client.close(), 0, client.stderr);
      }

      const listed = JSON.parse((await cli(home, ["list", "--json"])).stdout) as {
        cards: unknown[];
      };
      assert.equal(listed.cards.length, 0);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-320: a write profile can still be narrowed to read-only and still writes otherwise", async () => {
    const home = await createDisposableHome();
    try {
      assert.equal((await cli(home, ["init", "--access", "write", "--json"])).exitCode, 0);

      const deniedCli = await cli(home, ["add", "Narrowed CLI", "--access", "read", "--json"]);
      assert.equal(deniedCli.exitCode, 1);
      assert.equal(
        (JSON.parse(deniedCli.stderr) as { error: { code: string } }).error.code,
        "ACCESS_DENIED",
      );

      assert.match(deniedCli.stderr, /mcp register --access write/);

      const deniedEnv = await cli(home, ["add", "Narrowed env", "--json"], {
        FABER_BOARD_ACCESS: "read",
      });
      assert.equal(deniedEnv.exitCode, 1);

      const readMcp = await McpTestClient.start(["--access", "read"], home.env);
      try {
        const deniedMcp = await readMcp.call("board_add", {
          agentModel: "Test",
          title: "Narrowed MCP",
        });
        assert.equal(deniedMcp.isError, true);
        assert.equal(
          (deniedMcp.structuredContent as { error: { code: string } }).error.code,
          "ACCESS_DENIED",
        );
      } finally {
        assert.equal(await readMcp.close(), 0, readMcp.stderr);
      }

      const addedCli = await cli(home, ["add", "Allowed CLI", "--json"]);
      assert.equal(addedCli.exitCode, 0, addedCli.stderr);

      const writeMcp = await McpTestClient.start([], home.env);
      try {
        const addedMcp = await writeMcp.call("board_add", {
          agentModel: "Test",
          title: "Allowed MCP",
        });
        assert.equal(addedMcp.isError, false);
      } finally {
        assert.equal(await writeMcp.close(), 0, writeMcp.stderr);
      }

      const listed = JSON.parse((await cli(home, ["list", "--json"])).stdout) as {
        cards: unknown[];
      };
      assert.equal(listed.cards.length, 2);
    } finally {
      await home.cleanup();
    }
  });

  it("AC-321: mcp register --access write on a read profile is refused in normal and preview modes with no file changed", async () => {
    const home = await createDisposableHome();
    try {
      const claudeFile = path.join(home.rootDir, ".claude.json");
      const original = JSON.stringify({ theme: "dark" }, null, 2);
      await fs.writeFile(claudeFile, original, { mode: 0o600 });

      assert.equal((await cli(home, ["init", "--access", "read", "--json"])).exitCode, 0);

      for (const extra of [["--preview"], []]) {
        const res = await cli(home, [
          "mcp",
          "register",
          "--client",
          "claude-code",
          "--access",
          "write",
          ...extra,
          "--json",
        ]);
        assert.equal(res.exitCode, 1);
        const err = JSON.parse(res.stderr) as { error: { code: string; message: string } };
        assert.equal(err.error.code, "ACCESS_DENIED");
        assert.match(err.error.message, /faber-board init/);
        assert.equal(await fs.readFile(claudeFile, "utf8"), original);
      }

      // Default read registration still succeeds.
      const readReg = await cli(home, ["mcp", "register", "--client", "claude-code"]);
      assert.equal(readReg.exitCode, 0, readReg.stderr);
    } finally {
      await home.cleanup();
    }
  });
});

describe("SQLite project keys and card keys (FR-01, FR-03, AC-323–AC-325)", () => {
  it("AC-323: rejects invalid SQLite --project keys in setup and preview with nothing written, and accepts valid keys", async () => {
    for (const badKey of ["My App", " DEMO", "DEMO ", "", "-bad", "a".repeat(65)]) {
      const home = await createDisposableHome();
      try {
        const configPath = path.join(home.boardHome, "config", "config.json");
        const dbPath = path.join(home.boardHome, "data", "board.sqlite");

        for (const previewArgs of [["--preview"], []]) {
          const res = await cli(home, [
            "init",
            `--project=${badKey}`,
            ...previewArgs,
            "--json",
          ]);
          assert.equal(res.exitCode, 1, `expected "${badKey}" to fail`);
          const err = JSON.parse(res.stderr) as { error: { code: string; message: string } };
          assert.equal(err.error.code, "INVALID_ARGUMENT");
          assert.match(err.error.message, /for example/i);
          assert.equal(await exists(configPath), false, "config must not be written");
          assert.equal(await exists(dbPath), false, "database must not be written");
        }
      } finally {
        await home.cleanup();
      }
    }

    for (const goodKey of ["my-app", "app.v2", "2026", "a".repeat(64)]) {
      const home = await createDisposableHome();
      try {
        const init = await cli(home, [
          "init",
          "--project",
          goodKey,
          "--access",
          "write",
          "--json",
        ]);
        assert.equal(init.exitCode, 0, `${goodKey}: ${init.stderr}`);
        const added = await cli(home, ["add", "First card", "--json"]);
        assert.equal(added.exitCode, 0, added.stderr);
        const cardKey = (JSON.parse(added.stdout) as { card: { key: string } }).card.key;
        assert.equal(cardKey, `${goodKey}-1`);
        const shown = await cli(home, ["show", cardKey, "--json"]);
        assert.equal(shown.exitCode, 0, shown.stderr);
      } finally {
        await home.cleanup();
      }
    }
  });

  it("AC-324: existing SQLite profile with a legacy project key still loads and setup without --project works", async () => {
    const home = await createDisposableHome();
    try {
      assert.equal((await cli(home, ["init", "--access", "read", "--json"])).exitCode, 0);
      const configPath = path.join(home.boardHome, "config", "config.json");
      const raw = JSON.parse(await fs.readFile(configPath, "utf8")) as {
        profiles: Record<string, { projectKey: string }>;
      };
      raw.profiles["local-sqlite"]!.projectKey = "My App";
      await fs.writeFile(configPath, JSON.stringify(raw, null, 2), { mode: 0o600 });

      const updated = await cli(home, ["init", "--access", "write", "--json"]);
      assert.equal(updated.exitCode, 0, updated.stderr);
      const result = JSON.parse(updated.stdout) as { project: { key: string }; access: string };
      assert.equal(result.project.key, "My App");
      assert.equal(result.access, "write");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-325: rejects card keys with surrounding spaces in CLI and MCP and leaves DEMO-1 unchanged", async () => {
    const home = await createDisposableHome();
    try {
      assert.equal(
        (await cli(home, ["init", "--project", "DEMO", "--access", "write", "--json"])).exitCode,
        0,
      );
      assert.equal((await cli(home, ["add", "Original title", "--json"])).exitCode, 0);

      for (const badKey of [" DEMO-1", "DEMO-1 "]) {
        const shown = await cli(home, ["show", badKey, "--json"]);
        assert.equal(shown.exitCode, 1);
        assert.equal(
          (JSON.parse(shown.stderr) as { error: { code: string } }).error.code,
          "INVALID_ARGUMENT",
        );

        const edited = await cli(home, ["edit", badKey, "--title", "Tampered", "--json"]);
        assert.equal(edited.exitCode, 1);
        assert.equal(
          (JSON.parse(edited.stderr) as { error: { code: string } }).error.code,
          "INVALID_ARGUMENT",
        );
      }

      const mcp = await McpTestClient.start([], home.env);
      try {
        const shown = await mcp.call("board_show", { key: " DEMO-1" });
        assert.equal(shown.isError, true);
        assert.equal(
          (shown.structuredContent as { error: { code: string } }).error.code,
          "INVALID_ARGUMENT",
        );

        const edited = await mcp.call("board_edit", { key: " DEMO-1", title: "Tampered" });
        assert.equal(edited.isError, true);
        assert.equal(
          (edited.structuredContent as { error: { code: string } }).error.code,
          "INVALID_ARGUMENT",
        );
      } finally {
        assert.equal(await mcp.close(), 0, mcp.stderr);
      }

      const verify = await cli(home, ["show", "DEMO-1", "--json"]);
      assert.equal(verify.exitCode, 0, verify.stderr);
      const card = (JSON.parse(verify.stdout) as { card: { title: string } }).card;
      assert.equal(card.title, "Original title");
    } finally {
      await home.cleanup();
    }
  });
});
