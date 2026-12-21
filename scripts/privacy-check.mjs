#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/**
 * Open-source hygiene and privacy scanner for tracked files and full git history.
 *
 * Scans:
 *   1. All git-tracked files (`git ls-files -z`)
 *   2. Full git history (`git log --all` authors, emails, committers, messages)
 *
 * Supports an external private denylist via:
 *   - `--denylist-file <path>` or `PRIVACY_DENYLIST_FILE` (one term per line, `#` comments ignored)
 *   - `PRIVACY_DENYLIST` (newline- or comma-separated terms, e.g. from CI secrets)
 *
 * `--require-denylist` (used by the trusted release check) fails when no private
 * terms are loaded or when the clone does not hold the full history, so the check
 * cannot pass open. Output never contains denylist terms, only entry numbers.
 *
 * Zero private identifiers are hardcoded in this repository.
 */

export class PrivacyCheckSetupError extends Error {
  constructor(message) {
    super(message);
    this.name = "PrivacyCheckSetupError";
  }
}

const BUILTIN_PATTERNS = [
  {
    id: "personal-email-domain",
    description: "Personal email address domain",
    regex: /\b[A-Za-z0-9._%+-]+@(?:gmail|yahoo|icloud|outlook|hotmail|protonmail|proton|me)\.com\b/i,
  },
  {
    id: "private-key-header",
    description: "Embedded private key block",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  },
  {
    id: "github-pat",
    description: "GitHub personal access token",
    regex: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  },
  {
    id: "local-user-home-path",
    description: "Host-specific home directory path",
    regex: /(?:\/Users\/(?!example\b|user\b|developer\b|runner\b)[A-Za-z0-9._-]+\/|\/home\/(?!example\b|user\b|developer\b|runner\b)[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\(?!example\b|user\b|developer\b|runner\b)[A-Za-z0-9._-]+\\)/,
  },
];

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".tgz",
  ".sqlite",
  ".db",
  ".woff",
  ".woff2",
]);

function loadDenylist(options) {
  const terms = [];

  const filePath = options.denylistFile ?? process.env["PRIVACY_DENYLIST_FILE"];
  if (filePath && filePath.trim().length > 0) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      throw new PrivacyCheckSetupError(`Denylist file not found: ${resolved}`);
    }
    const content = fs.readFileSync(resolved, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length > 0 && !trimmed.startsWith("#")) {
        terms.push(trimmed);
      }
    }
  }

  const envTerms = process.env["PRIVACY_DENYLIST"];
  if (envTerms && envTerms.trim().length > 0) {
    for (const raw of envTerms.split(/[\r\n,]+/)) {
      const trimmed = raw.trim();
      if (trimmed.length > 0 && !trimmed.startsWith("#")) {
        terms.push(trimmed);
      }
    }
  }

  return terms;
}

function runGit(repoDir, args) {
  return execFileSync("git", args, {
    cwd: repoDir,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
}

function scanTextLines(content, denylistLower, sourceLabel, findings) {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    for (const rule of BUILTIN_PATTERNS) {
      if (rule.regex.test(line)) {
        findings.push({
          scope: sourceLabel,
          line: lineNo,
          rule: rule.id,
          message: rule.description,
        });
      }
    }

    const lower = line.toLowerCase();
    for (let t = 0; t < denylistLower.length; t += 1) {
      const term = denylistLower[t];
      if (term && lower.includes(term)) {
        findings.push({
          scope: sourceLabel,
          line: lineNo,
          rule: `denylist#${t + 1}`,
          message: `Matched private denylist entry #${t + 1}`,
        });
      }
    }
  }
}

export function runPrivacyCheck(options = {}) {
  const repoDir = path.resolve(options.repoDir ?? process.cwd());
  const denylist = options.denylist ?? loadDenylist(options);
  const denylistLower = denylist.map((t) => t.toLowerCase());
  const findings = [];

  if (options.requireDenylist) {
    if (denylist.length === 0) {
      throw new PrivacyCheckSetupError(
        "A private denylist is required but none was loaded: set PRIVACY_DENYLIST or pass --denylist-file with at least one term.",
      );
    }
    if (runGit(repoDir, ["rev-parse", "--is-shallow-repository"]).trim() === "true") {
      throw new PrivacyCheckSetupError(
        "A full-history scan is required but the clone is shallow: fetch the complete history first.",
      );
    }
  }

  // 1. Scan all tracked files
  const trackedRaw = runGit(repoDir, ["ls-files", "-z"]);
  const trackedFiles = trackedRaw.split("\0").filter((f) => f.length > 0);

  for (const relPath of trackedFiles) {
    const ext = path.extname(relPath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) {
      continue;
    }
    const absPath = path.join(repoDir, relPath);
    if (!fs.existsSync(absPath)) {
      continue;
    }
    const buf = fs.readFileSync(absPath);
    // Skip binary buffers containing NUL bytes
    if (buf.includes(0)) {
      continue;
    }
    scanTextLines(buf.toString("utf8"), denylistLower, `file:${relPath}`, findings);
  }

  // 2. Scan full git history (all refs: author, committer, messages)
  // A repository with no commits has nothing to scan; any other git failure must
  // stop the check instead of passing as an empty history.
  const commitCount = Number(runGit(repoDir, ["rev-list", "--all", "--count"]).trim());
  const logRaw =
    commitCount === 0
      ? ""
      : runGit(repoDir, ["log", "--all", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x1e"]);

  const records = logRaw.split("\x1e").filter((r) => r.trim().length > 0);
  for (const record of records) {
    const parts = record.trimStart().split("\0");
    const hash = (parts[0] ?? "").trim();
    const authorName = parts[1] ?? "";
    const authorEmail = parts[2] ?? "";
    const committerName = parts[3] ?? "";
    const committerEmail = parts[4] ?? "";
    const body = parts.slice(5).join("\0");

    const shortHash = hash.slice(0, 12);
    const combined = [
      `author_name: ${authorName}`,
      `author_email: ${authorEmail}`,
      `committer_name: ${committerName}`,
      `committer_email: ${committerEmail}`,
      body,
    ].join("\n");

    scanTextLines(combined, denylistLower, `commit:${shortHash}`, findings);
  }

  return {
    ok: findings.length === 0,
    trackedFilesScanned: trackedFiles.length,
    commitsScanned: records.length,
    denylistEntries: denylist.length,
    findings,
  };
}

function main() {
  const parsed = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    allowPositionals: false,
    options: {
      repo: { type: "string" },
      "denylist-file": { type: "string" },
      json: { type: "boolean", default: false },
      "require-denylist": { type: "boolean", default: false },
    },
  });

  let result;
  try {
    result = runPrivacyCheck({
      repoDir: parsed.values.repo,
      denylistFile: parsed.values["denylist-file"],
      requireDenylist: parsed.values["require-denylist"],
    });
  } catch (err) {
    const message =
      err instanceof PrivacyCheckSetupError
        ? err.message
        : "Could not read the repository or its history with git.";
    if (parsed.values.json) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: message }, null, 2)}\n`);
    }
    process.stderr.write(`Privacy check ERROR: ${message}\n`);
    process.exitCode = 2;
    return;
  }

  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    const scope =
      result.denylistEntries === 0
        ? "built-in patterns only, private terms not checked"
        : `${result.denylistEntries} denylist terms`;
    process.stdout.write(
      `Privacy check PASSED (${result.trackedFilesScanned} tracked files, ${result.commitsScanned} commits, ${scope}).\n`,
    );
  } else {
    process.stderr.write(
      `Privacy check FAILED with ${result.findings.length} finding(s):\n`,
    );
    for (const f of result.findings) {
      process.stderr.write(`  - ${f.scope}:${f.line} [${f.rule}] ${f.message}\n`);
    }
  }

  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
