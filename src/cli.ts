#!/usr/bin/env node
import { parseArgs } from "node:util";
import { formatDoctorHuman, runDoctorCommand } from "./commands/doctor.js";
import { formatInitHuman, runInitCommand } from "./commands/init.js";
import { BoardError, getErrorMessage, isBoardError } from "./domain/errors.js";
import { collectEnvSecrets, redactText } from "./domain/redact.js";
import type { AccessMode, ProviderKind } from "./domain/types.js";

/**
 * Thin CLI entrypoint for `faber-board` (ARCH-02, ERR-04, SEC-05).
 */

const PACKAGE_VERSION = "0.1.0-alpha.0";
const MIN_NODE_MAJOR = 24;

function assertNodeVersion(): void {
  const major = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  if (Number.isNaN(major) || major < MIN_NODE_MAJOR) {
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: `Node.js ${MIN_NODE_MAJOR} or newer is required (detected ${process.versions.node}).`,
    });
  }
}

function usage(): string {
  return [
    "faber-board — Personal AI-agent task board CLI",
    "",
    "Usage:",
    "  faber-board init [options]",
    "  faber-board doctor [options]",
    "",
    "Init options:",
    "  --preview              Show planned changes without writing files",
    "  --provider <sqlite>    Provider to configure (default: sqlite)",
    "  --profile <name>       Profile name (default: local-sqlite)",
    "  --project <key>        Starter project key (default: PERSONAL)",
    "  --identity <id>        Local profile identity (default: local-user)",
    "  --access <read|write>  Profile access level (default: read)",
    "  --json                 Output structured JSON",
    "",
    "Doctor options:",
    "  --profile <name>       Inspect a specific profile",
    "  --json                 Output structured JSON",
    "",
    "Global options:",
    "  -h, --help             Show this help message",
    "  -v, --version          Show CLI version",
  ].join("\n");
}

function parseProvider(value: string | undefined): ProviderKind | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "sqlite" || value === "vikunja") {
    return value;
  }
  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Unsupported provider "${value}".`,
  });
}

function parseAccess(value: string | undefined): AccessMode | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "read" || value === "write") {
    return value;
  }
  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Invalid --access value "${value}". Expected "read" or "write".`,
  });
}

export async function runCli(argv: readonly string[]): Promise<number> {
  assertNodeVersion();

  const [command, ...rest] = argv;
  if (command === undefined || command === "-h" || command === "--help" || command === "help") {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  if (command === "-v" || command === "--version") {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  if (command === "init") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: false,
      options: {
        preview: { type: "boolean", default: false },
        provider: { type: "string" },
        profile: { type: "string" },
        project: { type: "string" },
        identity: { type: "string" },
        access: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${usage()}\n`);
      return 0;
    }

    const provider = parseProvider(parsed.values.provider);
    const access = parseAccess(parsed.values.access);

    const result = await runInitCommand({
      preview: parsed.values.preview,
      ...(provider !== undefined ? { provider } : {}),
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(parsed.values.project !== undefined ? { projectKey: parsed.values.project } : {}),
      ...(parsed.values.identity !== undefined ? { identity: parsed.values.identity } : {}),
      ...(access !== undefined ? { access } : {}),
    });

    if (parsed.values.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatInitHuman(result)}\n`);
    }
    return 0;
  }

  if (command === "doctor") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: false,
      options: {
        profile: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${usage()}\n`);
      return 0;
    }

    const report = await runDoctorCommand({
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
    });

    if (parsed.values.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatDoctorHuman(report)}\n`);
    }
    return report.ok ? 0 : 1;
  }

  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Unknown command "${command}". Run \`faber-board --help\` for available commands.`,
  });
}

async function main(): Promise<void> {
  const jsonRequested = process.argv.includes("--json");
  try {
    const exitCode = await runCli(process.argv.slice(2));
    process.exitCode = exitCode;
  } catch (err: unknown) {
    const secrets = collectEnvSecrets(process.env);
    const code = isBoardError(err) ? err.code : "INVALID_ARGUMENT";
    const safeMessage = redactText(getErrorMessage(err), secrets);

    if (jsonRequested) {
      process.stderr.write(`${JSON.stringify({ ok: false, error: { code, message: safeMessage } })}\n`);
    } else {
      process.stderr.write(`Error [${code}]: ${safeMessage}\n`);
    }
    process.exitCode = 1;
  }
}

void main();
