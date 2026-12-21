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

interface ScannerReport {
  ok: boolean;
  error?: string;
  denylistEntries?: number;
  commitsScanned?: number;
  findings?: Array<{ scope: string; rule: string; message: string }>;
}

// Keep any denylist from the developer's shell or CI out of these isolated runs.
const NO_AMBIENT_DENYLIST: NodeJS.ProcessEnv = { PRIVACY_DENYLIST: "", PRIVACY_DENYLIST_FILE: "" };

function runPrivacyScanner(
  repoDir: string,
  extraArgs: readonly string[] = [],
  env?: NodeJS.ProcessEnv,
): { exitCode: number; report: ScannerReport; output: string } {
  try {
    const out = execFileSync(
      process.execPath,
      [PRIVACY_SCRIPT, "--repo", repoDir, "--json", ...extraArgs],
      { encoding: "utf8", env: { ...process.env, ...NO_AMBIENT_DENYLIST, ...env }, stdio: "pipe" },
    );
    return { exitCode: 0, report: JSON.parse(out), output: out };
  } catch (err: unknown) {
    const execErr = err as { status?: number; stdout?: string; stderr?: string };
    return {
      exitCode: execErr.status ?? 1,
      report: JSON.parse(execErr.stdout ?? "{}"),
      output: `${execErr.stdout ?? ""}${execErr.stderr ?? ""}`,
    };
  }
}

async function makeRepo(tmpDir: string): Promise<string> {
  const repoDir = path.join(tmpDir, "repo");
  await fs.mkdir(repoDir, { recursive: true });
  runGit(repoDir, ["init", "-q"]);
  runGit(repoDir, ["config", "user.name", "synthetic-dev"]);
  runGit(repoDir, ["config", "user.email", "12345+synthetic@users.noreply.github.com"]);
  runGit(repoDir, ["config", "commit.gpgsign", "false"]);
  await fs.writeFile(path.join(repoDir, "README.md"), "# Clean Synthetic Project\n", "utf8");
  runGit(repoDir, ["add", "README.md"]);
  runGit(repoDir, ["commit", "-q", "-m", "chore: clean initial commit"]);
  return repoDir;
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
        (fileViolation.report.findings ?? []).some((f) => f.scope === "file:notes.txt"),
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
        (historyViolation.report.findings ?? []).some(
          (f) => f.scope.startsWith("commit:") && f.rule === "personal-email-domain",
        ),
        true,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails closed in release mode when the private denylist is missing or empty", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "faber-board-privacy-"));
    try {
      const repoDir = await makeRepo(tmpDir);
      const commentsOnly = path.join(tmpDir, "empty-denylist.txt");
      await fs.writeFile(commentsOnly, "# no terms yet\n\n", "utf8");

      // Without release mode, an empty list still passes on built-in patterns.
      const localRun = runPrivacyScanner(repoDir);
      assert.equal(localRun.exitCode, 0);
      assert.equal(localRun.report.denylistEntries, 0);

      const unset = runPrivacyScanner(repoDir, ["--require-denylist"]);
      assert.equal(unset.exitCode, 2);
      assert.equal(unset.report.ok, false);
      assert.match(unset.report.error ?? "", /private denylist is required/);

      const blankSecret = runPrivacyScanner(repoDir, ["--require-denylist"], { PRIVACY_DENYLIST: " , \n" });
      assert.equal(blankSecret.exitCode, 2);
      assert.match(blankSecret.report.error ?? "", /private denylist is required/);

      const emptyFile = runPrivacyScanner(repoDir, ["--require-denylist", "--denylist-file", commentsOnly]);
      assert.equal(emptyFile.exitCode, 2);
      assert.match(emptyFile.report.error ?? "", /private denylist is required/);

      const missingFile = runPrivacyScanner(repoDir, [
        "--require-denylist",
        "--denylist-file",
        path.join(tmpDir, "does-not-exist.txt"),
      ]);
      assert.equal(missingFile.exitCode, 2);
      assert.match(missingFile.report.error ?? "", /Denylist file not found/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("passes a clean fixture in release mode and reports history matches without printing terms", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "faber-board-privacy-"));
    try {
      const repoDir = await makeRepo(tmpDir);
      const terms = ["SyntheticAuthorName", "synthetic-author-mail", "SyntheticCommitterName", "synthetic-committer-mail", "SYNTHETIC_MESSAGE_TERM", "SYNTHETIC_FILE_TERM"];
      const secret = terms.join("\n");

      const clean = runPrivacyScanner(repoDir, ["--require-denylist"], { PRIVACY_DENYLIST: secret });
      assert.equal(clean.exitCode, 0);
      assert.equal(clean.report.ok, true);
      assert.equal(clean.report.denylistEntries, terms.length);

      const commit = (file: string, message: string, env: NodeJS.ProcessEnv): Promise<void> =>
        fs.writeFile(path.join(repoDir, file), `${file}\n`, "utf8").then(() => {
          runGit(repoDir, ["add", file]);
          runGit(repoDir, ["commit", "-q", "-m", message], env);
        });
      await commit("a.txt", "chore: a", { GIT_AUTHOR_NAME: "SyntheticAuthorName" });
      await commit("b.txt", "chore: b", { GIT_AUTHOR_EMAIL: "synthetic-author-mail@example.invalid" });
      await commit("c.txt", "chore: c", { GIT_COMMITTER_NAME: "SyntheticCommitterName" });
      await commit("d.txt", "chore: d", { GIT_COMMITTER_EMAIL: "synthetic-committer-mail@example.invalid" });
      await commit("e.txt", "chore: e\n\nBody mentions SYNTHETIC_MESSAGE_TERM.", {});
      await fs.writeFile(path.join(repoDir, "notes.txt"), "See SYNTHETIC_FILE_TERM.\n", "utf8");
      runGit(repoDir, ["add", "notes.txt"]);
      runGit(repoDir, ["commit", "-q", "-m", "docs: notes"]);

      const dirty = runPrivacyScanner(repoDir, ["--require-denylist"], { PRIVACY_DENYLIST: secret });
      assert.equal(dirty.exitCode, 1);
      const rules = new Set(
        (dirty.report.findings ?? []).map((f) => `${f.scope.split(":")[0]}:${f.rule}`),
      );
      assert.deepEqual(
        [...rules].sort(),
        ["commit:denylist#1", "commit:denylist#2", "commit:denylist#3", "commit:denylist#4", "commit:denylist#5", "file:denylist#6"],
      );
      for (const term of terms) {
        assert.equal(dirty.output.toLowerCase().includes(term.toLowerCase()), false, "output must not reveal denylist terms");
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("refuses a shallow clone in release mode and never passes when git cannot read history", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "faber-board-privacy-"));
    try {
      const repoDir = await makeRepo(tmpDir);
      await fs.writeFile(path.join(repoDir, "second.txt"), "second\n", "utf8");
      runGit(repoDir, ["add", "second.txt"]);
      runGit(repoDir, ["commit", "-q", "-m", "chore: second"]);

      const shallowDir = path.join(tmpDir, "shallow");
      runGit(tmpDir, ["clone", "-q", "--depth", "1", `file://${repoDir}`, shallowDir]);
      const shallow = runPrivacyScanner(shallowDir, ["--require-denylist"], { PRIVACY_DENYLIST: "SYNTHETIC_TERM" });
      assert.equal(shallow.exitCode, 2);
      assert.match(shallow.report.error ?? "", /shallow/);

      const notARepo = path.join(tmpDir, "plain");
      await fs.mkdir(notARepo);
      const broken = runPrivacyScanner(notARepo, [], { GIT_CEILING_DIRECTORIES: tmpDir });
      assert.equal(broken.exitCode, 2);
      assert.equal(broken.report.ok, false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
