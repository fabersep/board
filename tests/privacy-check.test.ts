import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

const PRIVACY_SCRIPT = path.resolve("scripts/privacy-check.mjs");

function runGit(cwd: string, args: readonly string[], env?: NodeJS.ProcessEnv): void {
  execFileSync("git", [...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: "pipe",
  });
}

function runPrivacyScanner(
  repoDir: string,
  extraArgs: readonly string[] = [],
  env?: NodeJS.ProcessEnv,
): { exitCode: number; report: { ok: boolean; findings: Array<{ scope: string; rule: string }> } } {
  try {
    const out = execFileSync(
      process.execPath,
      [PRIVACY_SCRIPT, "--repo", repoDir, "--json", ...extraArgs],
      { encoding: "utf8", env: { ...process.env, ...env } },
    );
    return { exitCode: 0, report: JSON.parse(out) };
  } catch (err: unknown) {
    const execErr = err as { status?: number; stdout?: string };
    return {
      exitCode: execErr.status ?? 1,
      report: JSON.parse(execErr.stdout ?? "{}"),
    };
  }
}

describe("Privacy check script (tracked files and full git history)", () => {
  it("passes on a clean synthetic repository and catches tracked-file and history violations", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "faber-board-privacy-"));
    const repoDir = path.join(tmpDir, "repo");
    const denylistFile = path.join(tmpDir, "synthetic-denylist.txt");

    try {
      await fs.mkdir(repoDir, { recursive: true });
      await fs.writeFile(denylistFile, "# Synthetic denylist\nSYNTHETIC_INTERNAL_HOST\n", "utf8");

      runGit(repoDir, ["init"]);
      runGit(repoDir, ["config", "user.name", "synthetic-dev"]);
      runGit(repoDir, ["config", "user.email", "12345+synthetic@users.noreply.github.com"]);

      await fs.writeFile(path.join(repoDir, "README.md"), "# Clean Synthetic Project\n", "utf8");
      runGit(repoDir, ["add", "README.md"]);
      runGit(repoDir, ["commit", "-m", "chore: clean initial commit"]);

      const cleanRun = runPrivacyScanner(repoDir, ["--denylist-file", denylistFile]);
      assert.equal(cleanRun.exitCode, 0);
      assert.equal(cleanRun.report.ok, true);

      // 1. Add a tracked file containing a synthetic denylist term.
      await fs.writeFile(
        path.join(repoDir, "notes.txt"),
        "Connect to SYNTHETIC_INTERNAL_HOST for testing.\n",
        "utf8",
      );
      runGit(repoDir, ["add", "notes.txt"]);
      runGit(repoDir, ["commit", "-m", "docs: add synthetic host reference"]);

      const fileViolation = runPrivacyScanner(repoDir, ["--denylist-file", denylistFile]);
      assert.equal(fileViolation.exitCode, 1);
      assert.equal(fileViolation.report.ok, false);
      assert.equal(
        fileViolation.report.findings.some((f) => f.scope === "file:notes.txt"),
        true,
      );

      // 2. Remove the term from tracked files, but add a personal email in git commit history.
      const syntheticEmail = ["synthetic.person", "gmail.com"].join("@");
      await fs.writeFile(path.join(repoDir, "notes.txt"), "Cleaned up.\n", "utf8");
      runGit(repoDir, ["add", "notes.txt"]);
      runGit(repoDir, ["commit", "-m", "fix: remove synthetic host"], {
        GIT_AUTHOR_EMAIL: syntheticEmail,
        GIT_COMMITTER_EMAIL: syntheticEmail,
      });

      const historyViolation = runPrivacyScanner(repoDir, ["--denylist-file", denylistFile]);
      assert.equal(historyViolation.exitCode, 1);
      assert.equal(historyViolation.report.ok, false);
      assert.equal(
        historyViolation.report.findings.some(
          (f) => f.scope.startsWith("commit:") && f.rule === "personal-email-domain",
        ),
        true,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
