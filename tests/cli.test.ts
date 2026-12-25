import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { runDoctorCommand, type DoctorProvider } from "../src/commands/doctor.js";
import { runInitCommand } from "../src/commands/init.js";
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

describe("CLI init, preview, and doctor (FR-03, FR-05)", () => {
  it("AC-12: init --preview outputs planned setup changes without creating or modifying files", async () => {
    const home = await createDisposableHome();
    try {
      const res = await runCliSubprocess(["init", "--preview", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });

      assert.equal(res.exitCode, 0, res.stderr);
      const plan = JSON.parse(res.stdout) as {
        preview: boolean;
        provider: string;
        configFile: string;
        databasePath: string;
        auditLogFile: string;
      };
      assert.equal(plan.preview, true);
      assert.equal(plan.provider, "sqlite");

      // Verify zero files or directories were created under boardHome
      await assert.rejects(() => fs.access(home.boardHome));
      await assert.rejects(() => fs.access(plan.configFile));
      await assert.rejects(() => fs.access(plan.databasePath));
      await assert.rejects(() => fs.access(plan.auditLogFile));
    } finally {
      await home.cleanup();
    }
  });

  it("AC-89 / AC-110 / AC-113: default SQLite setup persists and preserves tasks across repeat init from two directories", async () => {
    const home = await createDisposableHome();
    try {
      const dirA = path.join(home.rootDir, "project-alpha");
      const dirB = path.join(home.rootDir, "project-beta");
      await fs.mkdir(dirA, { recursive: true });
      await fs.mkdir(dirB, { recursive: true });

      const first = await runCliSubprocess(["init", "--json"], {
        cwd: dirA,
        env: home.env,
      });
      assert.equal(first.exitCode, 0, first.stderr);
      const firstData = JSON.parse(first.stdout) as {
        provider: string;
        project: { key: string; cardCount: number };
        projectCreated: boolean;
        databasePath: string;
        access: string;
      };

      assert.equal(firstData.provider, "sqlite");
      assert.equal(firstData.project.key, "PERSONAL");
      assert.equal(firstData.projectCreated, true);
      assert.equal(firstData.access, "read");
      assert.equal(path.isAbsolute(firstData.databasePath), true);

      // Insert a task into the persistent SQLite DB to verify AC-110 & AC-113 preservation.
      const db = new DatabaseSync(firstData.databasePath);
      try {
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO cards (key, project_key, title, description, stage, native_column, type, priority, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'task', 2, 1, ?, ?)`,
        ).run("PERSONAL-1", "PERSONAL", "Preserved starter task", "", "backlog", "Backlog", now, now);
      } finally {
        db.close();
      }

      // Repeat init from a completely different working directory (dirB).
      const second = await runCliSubprocess(["init", "--json"], {
        cwd: dirB,
        env: home.env,
      });
      assert.equal(second.exitCode, 0, second.stderr);
      const secondData = JSON.parse(second.stdout) as {
        project: { key: string; cardCount: number };
        projectCreated: boolean;
        databasePath: string;
      };

      assert.equal(secondData.databasePath, firstData.databasePath);
      assert.equal(secondData.projectCreated, false);
      assert.equal(secondData.project.cardCount, 1);

      // Verify the exact original task remains intact under PERSONAL-1.
      const verifyDb = new DatabaseSync(secondData.databasePath, { readOnly: true });
      try {
        const row = verifyDb
          .prepare("SELECT key, title FROM cards WHERE key = ?")
          .get("PERSONAL-1") as { key?: string; title?: string } | undefined;
        assert.equal(row?.key, "PERSONAL-1");
        assert.equal(row?.title, "Preserved starter task");
      } finally {
        verifyDb.close();
      }
    } finally {
      await home.cleanup();
    }
  });

  it("AC-13 / AC-117: doctor reports pass/warn/fail checks and identifies absolute SQLite database path", async () => {
    const home = await createDisposableHome();
    try {
      const initRes = await runInitCommand({
        pathOptions: { env: home.env },
      });
      assert.equal(initRes.preview, false);

      const doctorRes = await runCliSubprocess(["doctor", "--json"], {
        cwd: home.rootDir,
        env: home.env,
      });
      assert.equal(doctorRes.exitCode, 0, doctorRes.stderr);

      const report = JSON.parse(doctorRes.stdout) as {
        ok: boolean;
        provider: string;
        databasePath: string;
        backupGuide: string;
        checks: Array<{ id: string; status: string; message: string }>;
      };

      assert.equal(report.ok, true);
      assert.equal(report.provider, "sqlite");
      assert.equal(path.isAbsolute(report.databasePath), true);
      assert.equal(report.databasePath, initRes.databasePath);
      assert.equal(report.backupGuide, "https://github.com/fabersep/board/blob/main/docs/backups.md");

      const byId = new Map(report.checks.map((c) => [c.id, c]));
      assert.equal(byId.get("config")?.status, "pass");
      assert.equal(byId.get("connectivity")?.status, "pass");
      assert.equal(byId.get("credentials")?.status, "pass");
      assert.equal(byId.get("stage_mappings")?.status, "pass");
      // Windows ACLs cannot be verified yet, so doctor warns there instead of passing.
      assert.equal(byId.get("permissions")?.status, process.platform === "win32" ? "warn" : "pass");
      assert.equal(byId.get("audit_log")?.status, "pass");

      // On POSIX, verify insecure permissions trigger a fail check.
      if (process.platform !== "win32") {
        await fs.chmod(initRes.configFile, 0o644);
        const failRes = await runCliSubprocess(["doctor", "--json"], {
          cwd: home.rootDir,
          env: home.env,
        });
        assert.equal(failRes.exitCode, 1);
        const failReport = JSON.parse(failRes.stdout) as {
          ok: boolean;
          checks: Array<{ id: string; status: string }>;
        };
        assert.equal(failReport.ok, false);
        assert.equal(
          failReport.checks.find((c) => c.id === "permissions")?.status,
          "fail",
        );
      }
    } finally {
      await home.cleanup();
    }
  });

  it("AC-102: doctor redacts credentials when a diagnostic check fails with a secret in use", async () => {
    const home = await createDisposableHome();
    try {
      const secretValue = "tk_super_secret_credential_424242";
      await runInitCommand({
        pathOptions: { env: home.env },
      });

      const leakyProvider: DoctorProvider = {
        kind: "sqlite",
        displayName: "Simulated Leaky Provider",
        getCapabilities() {
          return {
            dates: "native",
            labels: "native",
            links: "native",
            parents: "native",
            dependencies: "native",
            checkpoints: "native",
            assignment: "native",
            conflictCheck: "conditional",
            assignmentGuarantee: "atomic",
          };
        },
        async getEffectiveAccess() {
          return "read";
        },
        async checkHealth() {
          throw new Error(`Auth failed with Bearer ${secretValue} and token=${secretValue}`);
        },
        async close() {
          // no-op
        },
      };

      const report = await runDoctorCommand({
        pathOptions: { env: { ...home.env, BOARD_API_TOKEN: secretValue } },
        knownSecrets: [secretValue],
        providerFactory: () => leakyProvider,
      });

      assert.equal(report.ok, false);
      const serialized = JSON.stringify(report);
      assert.equal(
        serialized.includes(secretValue),
        false,
        "Credential value must never appear in doctor diagnostics output",
      );
      assert.equal(serialized.includes("[REDACTED]"), true);
    } finally {
      await home.cleanup();
    }
  });
});

describe("Old Node.js versions (FR-03)", () => {
  /** Runs the real entry file while the process reports another Node.js version. */
  const runAs = (version: string, ...args: string[]) => {
    const fake = `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${version}" } });`;
    return promisify(execFile)(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(fake)}`, CLI_ENTRY, ...args])
      .then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (err: { code: number; stdout: string; stderr: string }) => err);
  };

  it("AC-316: names the required and the running version and how to install a newer one", async () => {
    const { code, stdout, stderr } = await runAs("22.14.0", "list");
    assert.deepEqual([code, stdout], [1, ""]);
    assert.match(stderr, /^Error \[UNSUPPORTED_OPERATION\]: Node\.js 24 or newer is required, but this is Node\.js 22\.14\.0 \(/);
    assert.match(stderr, /nvm install 24\n.*npm install -g @fabersep\/board\n$/);
    assert.equal((await runAs("24.0.0", "--version")).code, 0);
  });

  it("AC-317: reports it as one JSON error with --json", async () => {
    const { code, stdout, stderr } = await runAs("22.14.0", "list", "--json");
    assert.deepEqual([code, stdout], [1, ""]);
    const { ok, error } = JSON.parse(stderr) as { ok: boolean; error: { code: string; message: string } };
    assert.deepEqual([ok, error.code], [false, "UNSUPPORTED_OPERATION"]);
    assert.match(error.message, /this is Node\.js 22\.14\.0/);
  });

  it("the entry file imports nothing before the version check", async () => {
    assert.doesNotMatch(await fs.readFile(CLI_ENTRY, "utf8"), /^\s*(import|export)\s.*from/m);
  });
});
