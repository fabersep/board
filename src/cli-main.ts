import { parseArgs } from "node:util";
import { formatDoctorHuman, runDoctorCommand } from "./commands/doctor.js";
import { runGuidedInit } from "./commands/init-guide.js";
import { formatInitHuman, runInitCommand } from "./commands/init.js";
import {
  applySetupPins,
  formatPinOutcomes,
  formatPinsChange,
  formatPinsList,
  pinsFailed,
  planSetupPins,
  runPinsChange,
  runPinsList,
} from "./commands/pins.js";
import { formatGitHubConnectHuman, runGitHubConnectCommand } from "./commands/connect-github.js";
import { formatVikunjaConnectHuman, runVikunjaConnectCommand } from "./commands/connect-vikunja.js";
import { normalizeVikunjaBaseUrl, parseVikunjaAddress, unencryptedNetwork } from "./providers/vikunja/http.js";
import { formatProvisionHuman, runProvisionCommand, type ProvisionPlan } from "./provisioning/orchestrator.js";
import type { InstallMode } from "./provisioning/types.js";
import * as readline from "node:readline/promises";
import { resolveBoardPaths } from "./config/paths.js";
import { loadBoardConfig } from "./config/store.js";

import {
  formatCardMutationHuman,
  formatCheckpointHuman,
  formatCommentHuman,
  formatLinkHuman,
  formatListHuman,
  formatNeedsHuman,
  formatShowHuman,
  formatTransferHuman,
  resolveTaskConnection,
  runAddCommand,
  runCheckpointCommand,
  runCommentCommand,
  runEditCommand,
  runLinkCommand,
  runListCommand,
  runMoveCommand,
  runNeedsCommand,
  runShowCommand,
  runTransferCommand,
} from "./commands/tasks.js";
import { BoardError, getErrorMessage, isBoardError } from "./domain/errors.js";
import type { PinOutcome } from "./pins/files.js";
import { formatRegistrations, MCP_CLIENTS, parseMcpClient, registerMcpClients, type ClientRegistration } from "./mcp/clients.js";
import { reserveStdoutForProtocol, runMcpServer } from "./mcp/server.js";
import { collectEnvSecrets, redactText } from "./domain/redact.js";
import { LINK_KINDS, type AccessMode, type ProviderKind } from "./domain/types.js";
import {
  validateCardType,
  validateLinkKind,
  validatePositiveInt,
  validatePriority,
  validateStage,
  validateStageFilter,
} from "./domain/validation.js";
import { PACKAGE_VERSION } from "./version.js";

/**
 * Thin command layer of `faber-board`, loaded by cli.ts (ARCH-02, ERR-04, SEC-05).
 */

function usage(): string {
  return [
    "faber-board — Personal AI-agent task board CLI",
    "",
    "Usage:",
    "  faber-board init [options]",
    "  faber-board init --provider vikunja --url <address> --project <id-or-identifier>",
    "                   [--view <id>] [--map <stage>=<bucket>]... [--access read|write]",
    "                   (token from FABER_BOARD_VIKUNJA_TOKEN or a hidden prompt)",
    "                   (plain HTTP to a remote address also needs --allow-insecure-http)",
    "  faber-board init --provider vikunja --install <native|compose> [--port <n>] [--preview] [--yes]",
    "                   (offered only where the method is qualified for this platform)",
    "  faber-board init --provider github --repo <owner/name> [--access read|write] [--yes]",
    "                   (token from FABER_BOARD_GITHUB_TOKEN or a hidden prompt; --yes creates missing labels)",
    "  faber-board doctor [options]",
    "  faber-board list [options]",
    "  faber-board show <key> [options]",
    "  faber-board add <title> [options]",
    "  faber-board edit <key> [options]",
    "  faber-board move <key> <stage> [options]",
    "  faber-board comment <key> <body> [options]",
    "  faber-board comment <key> --checkpoint --done <text> --check <result:name>...",
    "                      --remaining <text> --next <text> --code <availability> [options]",
    "  faber-board needs <key> <blocker> [--remove] [options]",
    "  faber-board link <key> <url> --kind <kind> [options]",
    "  faber-board transfer <key> --to <identity-or-profile> [options]",
    "  faber-board mcp [--profile <name>] [--access <read|write>]   Run the local stdio MCP server",
    `  faber-board mcp register --client <${MCP_CLIENTS.join("|")}>... [--profile <name>] [--access <read|write>] [--preview]`,
    `  faber-board init ... --mcp-client <${MCP_CLIENTS.join("|")}>   Register MCP only in the selected clients`,
    "  faber-board pins [--repo <path>]             List the workflow pins and their state",
    "  faber-board pins on|off|reset <pin>...       Turn workflow pins on or off",
    "",
    "Checkpoint options (comment --checkpoint):",
    "  --done <text>          Completed work (required)",
    "  --check <result:name>  Check result: passed, failed or skipped (repeatable, required)",
    "  --remaining <text>     Remaining work (required)",
    "  --next <text>          Precise next action (required)",
    "  --code <availability>  none | unknown | local_edits | local_commit | remote (required)",
    "  --branch, --revision   Required for local_commit and remote",
    "  --remote-ref <ref>     Required for remote (confirmed publication)",
    "  --phase, --decision, --blocker, --evidence  Optional details",
    "",
    "Signing (add, comment):",
    AGENT_OPTION,
    "",
    "Parent options: add/edit --parent <card-key>; edit --clear-parent; add --type epic marks a card as a plan",
    "",
    "List filters and paging:",
    ...LIST_OPTIONS,
    "",
    "Run `faber-board <command> --help` for the options of one command.",
    "",
    "Common options:",
    "  --profile <name>       Select a configured profile",
    "  --access <read|write>  Startup access (cannot exceed the profile's saved access)",
    "  --json                 Output structured JSON",
    "  -h, --help             Show this help message",
    "  -v, --version          Show CLI version",
  ].join("\n");
}

const LIST_OPTIONS: readonly string[] = [
  "  --project <key>        Project key (default: the profile's project)",
  "  --stage <stage>        One stage, or unmapped for columns without a stage",
  "  --active               Only ready, in progress, in review or waiting for a person",
  "  --parent <card-key>    Direct children of one card",
  "  --assignee <name>      Cards assigned to this account",
  "  --priority <1-5>       Cards with this priority",
  "  --label <label>        Cards with this label",
  "  --updated-since <time> Cards updated since an ISO-8601 timestamp",
  "  --limit <1-200>        Cards per page (default 50)",
  "  --offset <n>           Skip this many matching cards",
];

const AGENT_OPTION = "  --agent <text>         Sign the text, for example \"Codex · GPT-6\" (or FABER_BOARD_AGENT)";

/** The signature of a CLI text: the option, else the environment; a person sets neither. */
function cliSignature(flag: string | undefined): { readonly signature?: string } {
  const signature = flag ?? (process.env["FABER_BOARD_AGENT"]?.trim() || undefined);
  return signature === undefined ? {} : { signature };
}

const PROFILE_OPTION = "  --profile <name>       Select a configured profile";
const ACCESS_OPTION = "  --access <read|write>  Startup access (cannot exceed the profile's saved access)";
const WRITE_OPTIONS: readonly string[] = [PROFILE_OPTION, ACCESS_OPTION];

const CARD_OPTIONS: readonly string[] = [
  "  --title <text>         Card title",
  "  --description <text>   Card description",
  "  --priority <1-5>       Priority",
  "  --label <label>        Label (repeatable)",
  "  --start-date <date>    Start date",
  "  --due-date <date>      Due date",
  "  --parent <card-key>    Parent card in the same project",
  "  --model <hint>         Model hint",
  "  --effort <hint>        Effort hint",
];

/** Usage and options of one card or diagnostic command (FR-04). */
function commandUsage(command: string): string {
  const commands: Record<string, readonly [string, readonly string[]]> = {
    doctor: ["doctor", [PROFILE_OPTION]],
    list: ["list", [PROFILE_OPTION, ...LIST_OPTIONS]],
    show: ["show <key>", [PROFILE_OPTION]],
    add: ["add <title>", [
      ...WRITE_OPTIONS, AGENT_OPTION, ...CARD_OPTIONS,
      "  --project <key>        Project key (default: the profile's project)",
      "  --stage <stage>        Initial stage (default backlog)",
      "  --type <task|epic>     Card type",
    ]],
    edit: ["edit <key>", [
      ...WRITE_OPTIONS, ...CARD_OPTIONS,
      "  --add-label <label>, --remove-label <label>  Change single labels (repeatable)",
      "  --clear-labels, --clear-start-date, --clear-due-date",
      "  --clear-model, --clear-effort, --clear-parent",
      "  --version <n>          Refuse the edit if the card changed",
    ]],
    move: ["move <key> <stage>", [...WRITE_OPTIONS, "  --stage <stage>        Destination, instead of the argument", "  --version <n>          Refuse the move if the card changed"]],
    comment: ["comment <key> <body>", [
      ...WRITE_OPTIONS,
      AGENT_OPTION,
      "  --body <text>          Comment, instead of the argument",
      "",
      "Handoff, instead of a comment body:",
      "  faber-board comment <key> --checkpoint --done <text> --check <result:name>...",
      "                      --remaining <text> --next <text> --code <availability>",
      "  --done, --remaining, --next and --code are required",
      "  --check <passed|failed|skipped>:<name>  (repeatable)",
      "  --code <none|unknown|local_edits|local_commit|remote>",
      "  --branch <name>, --revision <id>, --remote-ref <ref>",
      "  --phase <text>, --decision <text>, --blocker <text>, --evidence <text>",
    ]],
    needs: ["needs <key> <blocker>", [...WRITE_OPTIONS, "  --remove               Remove the dependency"]],
    link: ["link <key> <url> --kind <kind>", [
      ...WRITE_OPTIONS,
      `  --kind <${LINK_KINDS.join("|")}>  Link type (required)`,
      "  --url <address>        Address, instead of the argument",
      "  --label <text>         Link label",
    ]],
    transfer: ["transfer <key> --to <identity-or-profile>", [...WRITE_OPTIONS, "  --to <target>          New owner (required)"]],
    mcp: ["mcp", [...WRITE_OPTIONS, "  --caller <name>        Caller identity", "", "Registration: faber-board mcp register --help"]],
  };
  const [synopsis, options] = commands[command]!;
  return [
    `Usage: faber-board ${synopsis} [options]`,
    "",
    ...options,
    "  --json                 Output structured JSON",
    "  -h, --help             Show this help",
  ].filter((line) => command !== "mcp" || !line.startsWith("  --json")).join("\n");
}

function initUsage(): string {
  return [
    "Usage: faber-board init [options]",
    "",
    "A terminal starts guided setup by default. An explicit provider or setup option,",
    "--preview, --yes, --json or redirected input or output uses scripted setup.",
    "",
    "  --provider <sqlite|vikunja|github>  Select a provider explicitly",
    "  --profile <name>               Select the profile to create or reuse",
    "  --access <read|write>           Choose access (new profiles default to read)",
    "  --project <key|id|identifier>  SQLite project key or existing Vikunja project",
    "  --identity <name>              SQLite ownership identity",
    "  --url <address>                Connect to an existing Vikunja server",
    "  --allow-insecure-http          Accept plain HTTP to a remote Vikunja address",
    "  --view <id>                    Choose its Kanban view",
    "  --repo <owner/name>            Connect one private GitHub repository",
    "  --project-key <key>            Override the project key for a Vikunja or GitHub connection",
    "  --map <stage>=<bucket>         Override a Vikunja bucket mapping (repeatable)",
    "  --install <native|compose>     Install Vikunja with a qualified local method",
    "  --port <n>                     Choose the loopback port for a new local install",
    `  --mcp-client <${MCP_CLIENTS.join("|")}>  Register a client (repeatable)`,
    "  --pins <ids|default|all|none>  Set the workflow pins of the named clients (IDs separated by commas)",
    "  --preview                      Show the setup plan without applying it",
    "  --yes                          Confirm a local installation or creating missing GitHub labels",
    "  --json                         Output structured JSON",
    "  -h, --help                     Show init help",
  ].join("\n");
}

function pinsUsage(): string {
  return [
    "Usage: faber-board pins [options]",
    "       faber-board pins on <pin...|default|all> [options]",
    "       faber-board pins off <pin...|all> [options]",
    "       faber-board pins reset <pin...|all> --repo <path>",
    "",
    "Pins are short rules in the instruction file of an AI tool. They tell agents when to move a card.",
    "",
    `  --client <${MCP_CLIENTS.join("|")}>  Only this tool (repeatable; default: every tool that uses Board)`,
    "  --repo <path>                  Use the AGENTS.md of this repository",
    "  --preview                      Show the changes without writing them",
    "  --json                         Output structured JSON",
    "  -h, --help                     Show this help",
  ].join("\n");
}

function mcpRegisterUsage(): string {
  return [
    "Usage: faber-board mcp register --client <name> [options]",
    "",
    `  --client <${MCP_CLIENTS.join("|")}>  Client to register (repeatable, required)`,
    "  --profile <name>               Select a configured profile (default: active)",
    "  --access <read|write>          Access for the registered server (default: read; write requires a write profile)",
    "  --preview                      Show the changes without writing them",
    "  --json                         Output structured JSON",
    "  -h, --help                     Show registration help",
  ].join("\n");
}

function parseProvider(value: string | undefined): ProviderKind | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "sqlite" || value === "vikunja" || value === "github") {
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

function parseIntFlag(value: string | undefined, flagName: string): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!/^-?\d+$/.test(value.trim())) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid ${flagName} value "${value}". Expected an integer.`,
    });
  }
  return Number.parseInt(value.trim(), 10);
}

function requirePositional(
  positionals: readonly string[],
  index: number,
  name: string,
  commandUsage: string,
): string {
  const value = positionals[index];
  if (value === undefined || value.trim().length === 0) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Missing required argument <${name}>. Usage: ${commandUsage}`,
    });
  }
  return value;
}

function parseInstallMode(raw: string): InstallMode {
  if (raw === "native") return "install-native";
  if (raw === "compose") return "install-compose";
  throw new BoardError({ code: "INVALID_ARGUMENT", message: `Invalid --install value "${raw}". Expected "native" or "compose".` });
}

function validatePort(port: number): number {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new BoardError({ code: "INVALID_ARGUMENT", message: `Invalid --port ${port}. Use 1024–65535.` });
  }
  return port;
}

/** One explicit confirmation before downloading or creating anything (FR-12). */
async function confirmInstall(plan: ProvisionPlan, yes: boolean, json: boolean): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Confirm the installation interactively, or pass --yes after reviewing `--preview`. Nothing was created.",
    });
  }
  if (!json) {
    process.stdout.write(`${formatProvisionHuman({ status: "preview", plan })}\n\n`);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question("Download and set up this local Vikunja now? [y/N]: ")).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

/** Parse repeated `--map <stage>=<bucket id or title>` flags. */
function parseMapFlags(values: readonly string[]): Record<string, string> {
  const mappings: Record<string, string> = {};
  for (const raw of values) {
    const separator = raw.indexOf("=");
    if (separator <= 0 || separator === raw.length - 1) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Invalid --map value "${raw}". Expected <stage>=<bucket id or title>.`,
      });
    }
    mappings[raw.slice(0, separator).trim()] = raw.slice(separator + 1).trim();
  }
  return mappings;
}

/**
 * Read an API token from its own environment variable or a hidden terminal prompt; never
 * from command arguments (FR-05).
 */
async function readToken(variable: string, name: string): Promise<string> {
  const fromEnv = process.env[variable]?.trim();
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return fromEnv;
  }
  if (!process.stdin.isTTY) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Set ${variable} or run in an interactive terminal to enter the ${name}.`,
    });
  }
  process.stdout.write(`${name} (input hidden): `);
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  try {
    return await new Promise<string>((resolve, reject) => {
      let value = "";
      const onData = (chunk: string): void => {
        for (const ch of chunk) {
          if (ch === "\r" || ch === "\n") {
            stdin.off("data", onData);
            resolve(value);
            return;
          }
          if (ch === "\u0003") {
            stdin.off("data", onData);
            reject(new BoardError({ code: "INVALID_ARGUMENT", message: "Token entry cancelled." }));
            return;
          }
          value = ch === "\u007f" ? value.slice(0, -1) : value + ch;
        }
      };
      stdin.on("data", onData);
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    process.stdout.write("\n");
  }
}

/** Parse a `--check <result>:<name>` flag; validation of the result happens in the domain. */
function parseCheckFlag(raw: string): { result: string; name: string } {
  const separator = raw.indexOf(":");
  if (separator <= 0) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid --check value "${raw}". Expected <passed|failed|skipped>:<check name>.`,
    });
  }
  return { result: raw.slice(0, separator), name: raw.slice(separator + 1) };
}

function withRegistrations(human: string, registrations: readonly ClientRegistration[]): string {
  if (registrations.length === 0) return human;
  return [human, "", ...formatRegistrations(registrations).map((line, i) => `${i === 0 ? "MCP clients:   " : "               "}${line}`)].join("\n");
}

function withPins(human: string, pins: readonly PinOutcome[]): string {
  if (pins.length === 0) return human;
  return [human, "", ...formatPinOutcomes(pins).map((line, i) => `${i === 0 ? "Workflow pins: " : "               "}${line}`)].join("\n");
}

function writeOutput(json: boolean, payload: unknown, humanText: string): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`${humanText}\n`);
  }
}

export async function runCli(argv: readonly string[]): Promise<number> {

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
        url: { type: "string" },
        view: { type: "string" },
        "project-key": { type: "string" },
        map: { type: "string", multiple: true },
        repo: { type: "string" },
        install: { type: "string" },
        port: { type: "string" },
        "allow-insecure-http": { type: "boolean" },
        yes: { type: "boolean", default: false },
        "mcp-client": { type: "string", multiple: true },
        pins: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${initUsage()}\n`);
      return 0;
    }

    const mcpClients = (parsed.values["mcp-client"] ?? []).map(parseMcpClient);
    const provider = parseProvider(parsed.values.provider);
    const access = parseAccess(parsed.values.access);

    if (parsed.values.repo !== undefined && provider !== "github") {
      throw new BoardError({ code: "INVALID_ARGUMENT", message: "--repo connects GitHub Issues. Add --provider github. Nothing was changed." });
    }

    const providerFlags = ["provider", "project", "identity", "url", "view", "project-key", "map", "repo", "install", "port", "allow-insecure-http", "pins"] as const;
    if (process.stdin.isTTY && process.stdout.isTTY && !parsed.values.json && !parsed.values.preview
      && !parsed.values.yes && providerFlags.every((flag) => parsed.values[flag] === undefined)) {
      return runGuidedInit({
        ...(parsed.values.profile === undefined ? {} : { profileName: parsed.values.profile }),
        ...(access === undefined ? {} : { access }),
        ...(parsed.values["mcp-client"] === undefined ? {} : { clients: mcpClients }),
      });
    }

    // Checked and planned before setup writes anything; output without --pins stays as it was.
    const pinPlans = parsed.values.pins === undefined ? null : await planSetupPins(parsed.values.pins, mcpClients);
    const writeSetup = async (payload: object, human: string, preview: boolean): Promise<number> => {
      const pins = pinPlans === null ? null : await applySetupPins(pinPlans, preview);
      writeOutput(parsed.values.json, pins === null ? payload : { ...payload, pins }, withPins(human, pins ?? []));
      return pinsFailed(pins ?? []) ? 1 : 0;
    };

    if (provider === "vikunja" && parsed.values.install !== undefined) {
      const mode = parseInstallMode(parsed.values.install);
      const rawPort = parseIntFlag(parsed.values.port, "--port");
      const yes = parsed.values.yes;
      const result = await runProvisionCommand({
        mode,
        ...(access !== undefined ? { access } : {}),
        preview: parsed.values.preview,
        confirm: (plan) => confirmInstall(plan, yes, parsed.values.json),
        ...(rawPort !== undefined ? { port: validatePort(rawPort) } : {}),
        ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      });
      // Register MCP only after a verified, active connection, and only in the selected clients.
      const registrations =
        result.status === "cancelled" || mcpClients.length === 0
          ? []
          : await registerMcpClients({
              clients: mcpClients,
              profileName: result.plan.profileName,
              access: result.plan.access,
              preview: result.status === "preview",
            });
      const payload = { ...result, clientRegistrations: registrations };
      const human = withRegistrations(formatProvisionHuman(result), registrations);
      if (result.status === "cancelled") {
        writeOutput(parsed.values.json, payload, human);
        return 1;
      }
      return writeSetup(payload, human, result.status === "preview");
    }

    if (provider === "vikunja") {
      const url = parsed.values.url;
      const project = parsed.values.project;
      if (url === undefined || project === undefined) {
        throw new BoardError({
          code: "INVALID_ARGUMENT",
          message: "Connecting Vikunja needs --url <address> and --project <id-or-identifier>.",
        });
      }
      // Refuse insecure addresses before asking for or sending any credential (AC-112).
      const allowInsecureHttp = parsed.values["allow-insecure-http"] === true;
      const baseUrl = normalizeVikunjaBaseUrl(url, allowInsecureHttp ? parseVikunjaAddress(url) : undefined);
      if (unencryptedNetwork(baseUrl) !== null) {
        process.stderr.write(`Warning: ${baseUrl} is not encrypted. The API token can be read on the network.\n`);
      }
      const rawView = parseIntFlag(parsed.values.view, "--view");
      const result = await runVikunjaConnectCommand({
        baseUrl,
        allowInsecureHttp,
        project,
        readToken: () => readToken("FABER_BOARD_VIKUNJA_TOKEN", "Vikunja API token"),
        preview: parsed.values.preview,
        mappings: parseMapFlags(parsed.values.map ?? []),
        ...(rawView !== undefined ? { viewId: validatePositiveInt(rawView, "view") } : {}),
        ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
        ...(parsed.values["project-key"] !== undefined ? { projectKey: parsed.values["project-key"] } : {}),
        ...(access !== undefined ? { access } : {}),
      });
      const registrations =
        mcpClients.length === 0
          ? []
          : await registerMcpClients({
              clients: mcpClients,
              profileName: result.profileName,
              access: result.access,
              preview: result.preview,
            });
      return writeSetup(
        { ...result, clientRegistrations: registrations },
        withRegistrations(formatVikunjaConnectHuman(result), registrations),
        result.preview,
      );
    }

    if (provider === "github") {
      if (parsed.values.repo === undefined) {
        throw new BoardError({ code: "INVALID_ARGUMENT", message: "Connecting GitHub Issues needs --repo <owner/name>." });
      }
      const result = await runGitHubConnectCommand({
        repository: parsed.values.repo,
        readToken: () => readToken("FABER_BOARD_GITHUB_TOKEN", "GitHub token"),
        preview: parsed.values.preview,
        createLabels: parsed.values.yes,
        ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
        ...(parsed.values["project-key"] !== undefined ? { projectKey: parsed.values["project-key"] } : {}),
        ...(access !== undefined ? { access } : {}),
      });
      const registrations = mcpClients.length === 0
        ? []
        : await registerMcpClients({ clients: mcpClients, profileName: result.profileName, access: result.access, preview: result.preview });
      return writeSetup(
        { ...result, clientRegistrations: registrations },
        withRegistrations(formatGitHubConnectHuman(result), registrations),
        result.preview,
      );
    }

    const result = await runInitCommand({
      preview: parsed.values.preview,
      ...(provider !== undefined ? { provider } : {}),
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(parsed.values.project !== undefined ? { projectKey: parsed.values.project } : {}),
      ...(parsed.values.identity !== undefined ? { identity: parsed.values.identity } : {}),
      ...(access !== undefined ? { access } : {}),
      ...(mcpClients.length > 0 ? { mcpClients } : {}),
    });

    return writeSetup(result, formatInitHuman(result), result.preview);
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
      process.stdout.write(`${commandUsage("doctor")}\n`);
      return 0;
    }

    const report = await runDoctorCommand({
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
    });

    writeOutput(parsed.values.json, report, formatDoctorHuman(report));
    return report.ok ? 0 : 1;
  }

  if (command === "pins") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        client: { type: "string", multiple: true },
        repo: { type: "string" },
        preview: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (parsed.values.help) {
      process.stdout.write(`${pinsUsage()}\n`);
      return 0;
    }
    const options = {
      ...(parsed.values.client === undefined ? {} : { clients: parsed.values.client.map(parseMcpClient) }),
      ...(parsed.values.repo === undefined ? {} : { repo: parsed.values.repo }),
    };
    const [action, ...ids] = parsed.positionals;
    if (action === undefined) {
      const result = await runPinsList(options);
      writeOutput(parsed.values.json, result, formatPinsList(result));
      return 0;
    }
    if (action !== "on" && action !== "off" && action !== "reset") {
      throw new BoardError({ code: "INVALID_ARGUMENT", message: `Unknown pins action "${action}". Use on, off or reset, or no action to list the pins.` });
    }
    const result = await runPinsChange(action, ids, { ...options, preview: parsed.values.preview });
    writeOutput(parsed.values.json, result, formatPinsChange(result));
    return pinsFailed(result.results) ? 1 : 0;
  }

  if (command === "list") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: false,
      options: {
        profile: { type: "string" },
        project: { type: "string" },
        stage: { type: "string" },
        active: { type: "boolean", default: false },
        parent: { type: "string" },
        assignee: { type: "string" },
        priority: { type: "string" },
        label: { type: "string" },
        "updated-since": { type: "string" },
        limit: { type: "string" },
        offset: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("list")}\n`);
      return 0;
    }

    const stage =
      parsed.values.stage !== undefined ? validateStageFilter(parsed.values.stage) : undefined;
    const rawPriority = parseIntFlag(parsed.values.priority, "--priority");
    const priority = rawPriority !== undefined ? validatePriority(rawPriority) : undefined;
    const limit = parseIntFlag(parsed.values.limit, "--limit");
    const offset = parseIntFlag(parsed.values.offset, "--offset");

    const result = await runListCommand({
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(parsed.values.project !== undefined ? { projectKey: parsed.values.project } : {}),
      ...(stage !== undefined ? { stage } : {}),
      ...(parsed.values.active ? { active: true } : {}),
      ...(parsed.values.parent !== undefined ? { parentKey: parsed.values.parent } : {}),
      ...(parsed.values.assignee !== undefined ? { assignee: parsed.values.assignee } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(parsed.values.label !== undefined ? { label: parsed.values.label } : {}),
      ...(parsed.values["updated-since"] !== undefined
        ? { updatedSince: parsed.values["updated-since"] }
        : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });

    // One line: indentation would add about 40% to a list of short rows (OQ-31).
    process.stdout.write(`${parsed.values.json ? JSON.stringify(result) : formatListHuman(result)}\n`);
    return 0;
  }

  if (command === "show") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("show")}\n`);
      return 0;
    }

    const cardKey = requirePositional(parsed.positionals, 0, "key", "faber-board show <key>");
    const result = await runShowCommand({
      cardKey,
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
    });

    writeOutput(parsed.values.json, result, formatShowHuman(result));
    return 0;
  }

  if (command === "add") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        project: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        stage: { type: "string" },
        type: { type: "string" },
        priority: { type: "string" },
        label: { type: "string", multiple: true },
        "start-date": { type: "string" },
        "due-date": { type: "string" },
        parent: { type: "string" },
        model: { type: "string" },
        effort: { type: "string" },
        agent: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("add")}\n`);
      return 0;
    }

    const title =
      parsed.values.title ??
      requirePositional(parsed.positionals, 0, "title", "faber-board add <title> [options]");
    const access = parseAccess(parsed.values.access);
    const stage =
      parsed.values.stage !== undefined ? validateStage(parsed.values.stage) : undefined;
    const cardType =
      parsed.values.type !== undefined ? validateCardType(parsed.values.type) : undefined;
    const rawPriority = parseIntFlag(parsed.values.priority, "--priority");
    const priority = rawPriority !== undefined ? validatePriority(rawPriority) : undefined;

    const result = await runAddCommand({
      title,
      ...cliSignature(parsed.values.agent),
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
      ...(parsed.values.project !== undefined ? { projectKey: parsed.values.project } : {}),
      ...(parsed.values.description !== undefined
        ? { description: parsed.values.description }
        : {}),
      ...(stage !== undefined ? { stage } : {}),
      ...(cardType !== undefined ? { type: cardType } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(parsed.values.label !== undefined ? { labels: parsed.values.label } : {}),
      ...(parsed.values["start-date"] !== undefined
        ? { startDate: parsed.values["start-date"] }
        : {}),
      ...(parsed.values["due-date"] !== undefined ? { dueDate: parsed.values["due-date"] } : {}),
      ...(parsed.values.parent !== undefined ? { parentKey: parsed.values.parent } : {}),
      ...(parsed.values.model !== undefined ? { modelHint: parsed.values.model } : {}),
      ...(parsed.values.effort !== undefined ? { effortHint: parsed.values.effort } : {}),
    });

    writeOutput(parsed.values.json, result, formatCardMutationHuman("Created", result));
    return 0;
  }

  if (command === "edit") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "string" },
        label: { type: "string", multiple: true },
        "add-label": { type: "string", multiple: true },
        "remove-label": { type: "string", multiple: true },
        "clear-labels": { type: "boolean", default: false },
        "start-date": { type: "string" },
        "clear-start-date": { type: "boolean", default: false },
        "due-date": { type: "string" },
        "clear-due-date": { type: "boolean", default: false },
        model: { type: "string" },
        "clear-model": { type: "boolean", default: false },
        effort: { type: "string" },
        "clear-effort": { type: "boolean", default: false },
        parent: { type: "string" },
        "clear-parent": { type: "boolean", default: false },
        version: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("edit")}\n`);
      return 0;
    }

    const cardKey = requirePositional(
      parsed.positionals,
      0,
      "key",
      "faber-board edit <key> [options]",
    );
    const access = parseAccess(parsed.values.access);
    const rawPriority = parseIntFlag(parsed.values.priority, "--priority");
    const priority = rawPriority !== undefined ? validatePriority(rawPriority) : undefined;
    const rawVersion = parseIntFlag(parsed.values.version, "--version");
    const expectedVersion =
      rawVersion !== undefined ? validatePositiveInt(rawVersion, "version") : undefined;

    const labels = parsed.values["clear-labels"] ? [] : parsed.values.label;
    const startDate = parsed.values["clear-start-date"] ? null : parsed.values["start-date"];
    const dueDate = parsed.values["clear-due-date"] ? null : parsed.values["due-date"];
    const modelHint = parsed.values["clear-model"] ? null : parsed.values.model;
    const effortHint = parsed.values["clear-effort"] ? null : parsed.values.effort;
    const parentKey = parsed.values["clear-parent"] ? null : parsed.values.parent;

    const result = await runEditCommand({
      cardKey,
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      ...(parsed.values.title !== undefined ? { title: parsed.values.title } : {}),
      ...(parsed.values.description !== undefined
        ? { description: parsed.values.description }
        : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(labels !== undefined ? { labels } : {}),
      ...(parsed.values["add-label"] !== undefined
        ? { addLabels: parsed.values["add-label"] }
        : {}),
      ...(parsed.values["remove-label"] !== undefined
        ? { removeLabels: parsed.values["remove-label"] }
        : {}),
      ...(startDate !== undefined ? { startDate } : {}),
      ...(dueDate !== undefined ? { dueDate } : {}),
      ...(modelHint !== undefined ? { modelHint } : {}),
      ...(effortHint !== undefined ? { effortHint } : {}),
      ...(parentKey !== undefined ? { parentKey } : {}),
    });

    writeOutput(parsed.values.json, result, formatCardMutationHuman("Updated", result));
    return 0;
  }

  if (command === "move") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        stage: { type: "string" },
        version: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("move")}\n`);
      return 0;
    }

    const cardKey = requirePositional(
      parsed.positionals,
      0,
      "key",
      "faber-board move <key> <stage>",
    );
    const rawStage =
      parsed.values.stage ??
      requirePositional(parsed.positionals, 1, "stage", "faber-board move <key> <stage>");
    const toStage = validateStage(rawStage);
    const access = parseAccess(parsed.values.access);
    const rawVersion = parseIntFlag(parsed.values.version, "--version");
    const expectedVersion =
      rawVersion !== undefined ? validatePositiveInt(rawVersion, "version") : undefined;

    const result = await runMoveCommand({
      cardKey,
      toStage,
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
    });

    writeOutput(parsed.values.json, result, formatCardMutationHuman("Moved", result));
    return 0;
  }

  if (command === "comment") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        body: { type: "string" },
        checkpoint: { type: "boolean", default: false },
        done: { type: "string" },
        check: { type: "string", multiple: true },
        remaining: { type: "string" },
        next: { type: "string" },
        code: { type: "string" },
        branch: { type: "string" },
        revision: { type: "string" },
        "remote-ref": { type: "string" },
        phase: { type: "string" },
        decision: { type: "string", multiple: true },
        blocker: { type: "string", multiple: true },
        evidence: { type: "string", multiple: true },
        agent: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("comment")}\n`);
      return 0;
    }

    const cardKey = requirePositional(
      parsed.positionals,
      0,
      "key",
      "faber-board comment <key> <body>",
    );
    const access = parseAccess(parsed.values.access);
    const common = {
      cardKey,
      ...cliSignature(parsed.values.agent),
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
    };

    if (parsed.values.checkpoint) {
      if (parsed.values.body !== undefined || parsed.positionals.length > 1) {
        throw new BoardError({
          code: "INVALID_ARGUMENT",
          message: "A checkpoint takes structured options (--done, --check, --remaining, --next, --code), not a free-text body.",
        });
      }
      const result = await runCheckpointCommand({
        ...common,
        draft: {
          ...(parsed.values.done !== undefined ? { completed: parsed.values.done } : {}),
          checks: (parsed.values.check ?? []).map(parseCheckFlag),
          ...(parsed.values.remaining !== undefined ? { remaining: parsed.values.remaining } : {}),
          ...(parsed.values.next !== undefined ? { nextAction: parsed.values.next } : {}),
          code: {
            ...(parsed.values.code !== undefined ? { availability: parsed.values.code } : {}),
            ...(parsed.values.branch !== undefined ? { branch: parsed.values.branch } : {}),
            ...(parsed.values.revision !== undefined ? { revision: parsed.values.revision } : {}),
            ...(parsed.values["remote-ref"] !== undefined
              ? { remoteRef: parsed.values["remote-ref"] }
              : {}),
          },
          ...(parsed.values.phase !== undefined ? { phase: parsed.values.phase } : {}),
          ...(parsed.values.decision !== undefined ? { decisions: parsed.values.decision } : {}),
          ...(parsed.values.blocker !== undefined ? { blockers: parsed.values.blocker } : {}),
          ...(parsed.values.evidence !== undefined ? { evidence: parsed.values.evidence } : {}),
        },
      });
      writeOutput(parsed.values.json, result, formatCheckpointHuman(result));
      return 0;
    }

    const body =
      parsed.values.body ??
      requirePositional(parsed.positionals, 1, "body", "faber-board comment <key> <body>");

    const result = await runCommentCommand({ ...common, body });

    writeOutput(parsed.values.json, result, formatCommentHuman(result));
    return 0;
  }

  if (command === "needs") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        remove: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("needs")}\n`);
      return 0;
    }

    const needsUsage = "faber-board needs <key> <blocker> [--remove]";
    const cardKey = requirePositional(parsed.positionals, 0, "key", needsUsage);
    const dependsOnKey = requirePositional(parsed.positionals, 1, "blocker", needsUsage);
    const access = parseAccess(parsed.values.access);

    const result = await runNeedsCommand({
      cardKey,
      dependsOnKey,
      action: parsed.values.remove ? "remove" : "add",
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
    });

    writeOutput(parsed.values.json, result, formatNeedsHuman(result));
    return 0;
  }

  if (command === "link") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        kind: { type: "string" },
        url: { type: "string" },
        label: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("link")}\n`);
      return 0;
    }

    const cardKey = requirePositional(
      parsed.positionals,
      0,
      "key",
      "faber-board link <key> <url> --kind <kind>",
    );
    const url =
      parsed.values.url ??
      requirePositional(
        parsed.positionals,
        1,
        "url",
        "faber-board link <key> <url> --kind <kind>",
      );
    const rawKind = parsed.values.kind;
    if (rawKind === undefined) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Missing required option --kind <pr|spec|issue|commit|doc|evidence|other>.",
      });
    }
    const kind = validateLinkKind(rawKind);
    const access = parseAccess(parsed.values.access);

    const result = await runLinkCommand({
      cardKey,
      kind,
      url,
      ...(parsed.values.label !== undefined ? { label: parsed.values.label } : {}),
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
    });

    writeOutput(parsed.values.json, result, formatLinkHuman(result));
    return 0;
  }

  if (command === "transfer") {
    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: true,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        to: { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });

    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("transfer")}\n`);
      return 0;
    }

    const cardKey = requirePositional(
      parsed.positionals,
      0,
      "key",
      "faber-board transfer <key> --to <identity-or-profile>",
    );
    const toTarget = parsed.values.to;
    if (toTarget === undefined || toTarget.trim().length === 0) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Missing required option --to <identity-or-profile>.",
      });
    }
    const access = parseAccess(parsed.values.access);

    const result = await runTransferCommand({
      cardKey,
      toTarget,
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
    });

    writeOutput(parsed.values.json, result, formatTransferHuman(result));
    return 0;
  }

  if (command === "mcp") {
    if (rest[0] === "register") {
      const parsed = parseArgs({
        args: rest.slice(1),
        strict: true,
        allowPositionals: false,
        options: {
          client: { type: "string", multiple: true },
          profile: { type: "string" },
          access: { type: "string" },
          preview: { type: "boolean", default: false },
          json: { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
      });
      if (parsed.values.help) {
        process.stdout.write(`${mcpRegisterUsage()}\n`);
        return 0;
      }
      const clients = (parsed.values.client ?? []).map(parseMcpClient);
      if (clients.length === 0) {
        throw new BoardError({
          code: "INVALID_ARGUMENT",
          message: `Select at least one client with --client (${MCP_CLIENTS.join(", ")}). Nothing was changed.`,
        });
      }
      const config = await loadBoardConfig(resolveBoardPaths().configFile);
      const profileName = parsed.values.profile ?? config?.activeProfile;
      const profile = profileName !== undefined ? config?.profiles[profileName] : undefined;
      if (config === null || profileName === undefined || profile === undefined) {
        throw new BoardError({
          code: "CONFIG_MISSING",
          message: "Set up a board with `faber-board init` before registering MCP clients. Nothing was changed.",
        });
      }
      const access = parseAccess(parsed.values.access) ?? "read";
      if (access === "write" && profile.access !== "write") {
        throw new BoardError({
          code: "ACCESS_DENIED",
          message: `Cannot register write access for read-only profile "${profileName}". Change the profile's access to write with \`faber-board init\`, then register again and restart the client. Nothing was changed.`,
        });
      }
      const registrations = await registerMcpClients({ clients, profileName, access, preview: parsed.values.preview });
      const human = [
        parsed.values.preview ? "FaberSEP Board — MCP Registration Preview (nothing is written)" : "FaberSEP Board — MCP Registration",
        "",
        `Profile: ${profileName} (${access} access)`,
        ...formatRegistrations(registrations),
        "",
        "Other clients and existing entries are unchanged. Restart the client to load the server.",
      ].join("\n");
      writeOutput(parsed.values.json, { profileName, access, registrations }, human);
      return 0;
    }

    const parsed = parseArgs({
      args: [...rest],
      strict: true,
      allowPositionals: false,
      options: {
        profile: { type: "string" },
        access: { type: "string" },
        caller: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (parsed.values.help) {
      process.stdout.write(`${commandUsage("mcp")}\n`);
      return 0;
    }
    const access = parseAccess(parsed.values.access);
    const startupOptions = {
      ...(parsed.values.profile !== undefined ? { profileName: parsed.values.profile } : {}),
      ...(access !== undefined ? { access } : {}),
      ...(parsed.values.caller !== undefined ? { caller: parsed.values.caller } : {}),
    };
    const { binding } = await resolveTaskConnection(startupOptions);
    const startup = binding.accessProfile;
    process.stderr.write(`[faber-board mcp] profile ${startup.profileName} (${startup.provider}), ${startup.access} access as "${startup.caller}"\n`);
    const write = reserveStdoutForProtocol();
    await runMcpServer({ version: PACKAGE_VERSION, write, ...startupOptions, startupBinding: binding });
    return 0;
  }

  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Unknown command "${command}". Run \`faber-board --help\` for available commands.`,
  });
}

export async function main(): Promise<void> {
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
