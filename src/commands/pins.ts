import * as path from "node:path";
import type { DiagnosticCheck } from "../domain/types.js";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import { clientName, isBoardRegistered, MCP_CLIENTS, type McpClientKind } from "../mcp/clients.js";
import { currentLines, currentStates, pinsOn, type PinState } from "../pins/block.js";
import { PINS, parsePinIds } from "../pins/catalog.js";
import {
  applyPins,
  claudeReadsAgents,
  findRepository,
  globalPinFile,
  openGlobalPins,
  openRepositoryPins,
  planEntries,
  planGlobalPins,
  refreshCommand,
  type HomeOptions,
  type PinFile,
  type PinOutcome,
  type PinPlan,
} from "../pins/files.js";

/** `faber-board pins` and the pins of scripted setup and doctor (Feature 06, FR-03, FR-04). */

export type PinAction = "on" | "off" | "reset";

interface ToolPins {
  readonly client: McpClientKind;
  readonly file: string;
  readonly block: { readonly characters: number; readonly approximateTokens: number };
  /** Set when the block holds text from another version. */
  readonly refresh: string | null;
  readonly problem?: string;
}

export interface PinsListResult {
  readonly pins: readonly {
    readonly id: string;
    readonly summary: string;
    readonly text: string;
    readonly default: PinState;
    readonly state: Readonly<Partial<Record<McpClientKind, PinState>>>;
    readonly repository?: { readonly entry: PinState | null; readonly state: Readonly<Partial<Record<McpClientKind, PinState>>> };
  }[];
  readonly tools: readonly ToolPins[];
  readonly repository?: { readonly file: string; readonly refresh: string | null; readonly claudeImport: string | null };
}

export interface PinsChangeResult {
  readonly action: PinAction;
  readonly preview: boolean;
  readonly results: readonly PinOutcome[];
  /** The line to add to CLAUDE.md, when Claude Code would not read the repository's AGENTS.md. */
  readonly claudeImport: string | null;
}

export interface PinsOptions {
  readonly clients?: readonly McpClientKind[];
  readonly repo?: string;
  readonly pathOptions?: HomeOptions;
}

type Opened = { readonly client: McpClientKind; readonly source: PinFile } | { readonly client: McpClientKind; readonly problem: string };

/** The instruction files of the tools that use Board. A file that cannot be used is reported, not skipped. */
async function openTools(options: PinsOptions, alsoUnregistered = false): Promise<readonly Opened[]> {
  const opened: Opened[] = [];
  for (const client of MCP_CLIENTS) {
    if (options.clients !== undefined && !options.clients.includes(client)) continue;
    try {
      if (!alsoUnregistered && !(await isBoardRegistered(client, options.pathOptions))) continue;
      opened.push({ client, source: await openGlobalPins(client, options.pathOptions) });
    } catch (err: unknown) {
      opened.push({ client, problem: getErrorMessage(err) });
    }
  }
  return opened;
}

async function claudeImportHint(root: string, options: PinsOptions): Promise<string | null> {
  const usesBoard = await isBoardRegistered("claude-code", options.pathOptions).catch(() => false);
  // This is only a hint: a CLAUDE.md that cannot be read must not hide the result of the command.
  if (!usesBoard || await claudeReadsAgents(root).catch(() => true)) return null;
  return `Claude Code does not read this AGENTS.md. Add this line to ${path.join(root, "CLAUDE.md")}:\n@AGENTS.md`;
}

export async function runPinsList(options: PinsOptions = {}): Promise<PinsListResult> {
  const root = options.repo === undefined ? null : await findRepository(options.repo);
  const repository = root === null ? null : await openRepositoryPins(root);
  const entries = repository === null ? null : currentStates(repository.block);
  const tools = await openTools(options);
  const readable = tools.flatMap((tool) => ("source" in tool ? [{ client: tool.client, on: pinsOn(tool.source.block) }] : []));
  return {
    pins: PINS.map((pin) => {
      const state = Object.fromEntries(readable.map(({ client, on }) => [client, on.has(pin.id) ? "on" : "off"])) as Partial<Record<McpClientKind, PinState>>;
      const entry = entries?.get(pin.id) ?? null;
      return {
        id: pin.id,
        summary: pin.summary,
        text: pin.text,
        default: pin.defaultOn ? "on" : "off",
        state,
        ...(entries === null ? {} : {
          repository: { entry, state: entry === null ? state : Object.fromEntries(readable.map(({ client }) => [client, entry])) },
        }),
      };
    }),
    tools: tools.map((tool) => {
      if ("problem" in tool) {
        return { client: tool.client, file: globalPinFile(tool.client, options.pathOptions), block: { characters: 0, approximateTokens: 0 }, refresh: null, problem: tool.problem };
      }
      const characters = currentLines(tool.source.block).join("\n").length;
      return { client: tool.client, file: tool.source.file, block: { characters, approximateTokens: Math.ceil(characters / 4) }, refresh: refreshCommand(tool.source) };
    }),
    ...(repository === null || root === null ? {} : {
      repository: {
        file: repository.file,
        refresh: refreshCommand(repository),
        claudeImport: repository.block.range === null ? null : await claudeImportHint(root, options),
      },
    }),
  };
}

function invalid(message: string): BoardError {
  return new BoardError({ code: "INVALID_ARGUMENT", message: `${message} Nothing was changed.` });
}

export async function runPinsChange(
  action: PinAction, values: readonly string[], options: PinsOptions & { readonly preview?: boolean } = {},
): Promise<PinsChangeResult> {
  const preview = options.preview === true;
  const ids = parsePinIds(values, action === "on" ? ["default", "all"] : ["all"]);
  if (options.repo !== undefined) {
    if (options.clients !== undefined) throw invalid("A repository's pins apply to every tool. Use --repo without --client.");
    const root = await findRepository(options.repo);
    const source = await openRepositoryPins(root);
    const everything = action === "reset" && values.includes("all");
    const plan = planEntries(source, everything ? [...source.block.entries.keys()] : ids, action === "reset" ? null : action);
    return {
      action, preview, results: [await applyPins(plan, preview)],
      claudeImport: action === "reset" ? null : await claudeImportHint(root, options),
    };
  }
  if (action === "reset") throw invalid("reset removes a repository's entries. Name the repository with --repo <path>.");

  // Turning pins off also works in a named tool that no longer uses Board.
  const tools = await openTools(options, action === "off" && options.clients !== undefined);
  const missing = (options.clients ?? []).filter((client) => !tools.some((tool) => tool.client === client));
  if (missing.length > 0 || tools.length === 0) {
    throw invalid(`Board is not registered in ${missing.length > 0 ? missing.join(", ") : "any AI tool"}. Register it with "faber-board mcp register --client <${MCP_CLIENTS.join("|")}>" first.`);
  }
  const results: PinOutcome[] = [];
  for (const tool of tools) {
    if ("problem" in tool) {
      results.push({
        client: tool.client, file: globalPinFile(tool.client, options.pathOptions), status: "failed", on: [], added: [], removed: [],
        error: tool.problem, retry: `faber-board pins ${action} ${values.join(" ")} --client ${tool.client}`,
      });
      continue;
    }
    const plan = action === "off" && values.includes("all") ? planGlobalPins(tool.source, []) : planEntries(tool.source, ids, action === "on" ? "on" : null);
    results.push(await applyPins(plan, preview));
  }
  return { action, preview, results, claudeImport: null };
}

/** Plan `init --pins` before setup changes anything, so a bad value or file stops it early. */
export async function planSetupPins(value: string, clients: readonly McpClientKind[]): Promise<readonly PinPlan[]> {
  const ids = parsePinIds([value], ["default", "all", "none"]);
  if (clients.length === 0) {
    throw invalid(`--pins needs an AI tool. Name one with --mcp-client <${MCP_CLIENTS.join("|")}>.`);
  }
  const plans: PinPlan[] = [];
  for (const client of new Set(clients)) plans.push(planGlobalPins(await openGlobalPins(client), ids));
  return plans;
}

export async function applySetupPins(plans: readonly PinPlan[], preview: boolean): Promise<readonly PinOutcome[]> {
  const results: PinOutcome[] = [];
  for (const plan of plans) results.push(await applyPins(plan, preview));
  return results;
}

/** The doctor line; null when no AI tool uses Board. */
export async function checkPins(pathOptions?: HomeOptions): Promise<DiagnosticCheck | null> {
  const { tools, pins } = await runPinsList(pathOptions === undefined ? {} : { pathOptions });
  if (tools.length === 0) return null;
  const notes = tools.map(({ client, refresh, problem }) => {
    if (problem !== undefined) return `${client}: ${problem}`;
    const on = pins.filter((pin) => pin.state[client] === "on").length;
    return refresh === null ? `${client}: ${on} of ${pins.length} on` : `${client}: old pin text. Refresh it with \`${refresh}\``;
  });
  const healthy = tools.every((tool) => tool.problem === undefined && tool.refresh === null);
  return { id: "pins", label: "Workflow pins", status: healthy ? "pass" : "warn", message: `${notes.join("; ")}.`.replace(/\.\.$/, ".") };
}

export function formatPinsList(result: PinsListResult): string {
  const usable = result.tools.filter((tool) => tool.problem === undefined);
  const lines = ["FaberSEP Board — Workflow Pins", ""];
  for (const pin of result.pins) {
    const states = (from: Readonly<Partial<Record<McpClientKind, PinState>>>) => usable.map(({ client }) => `${clientName(client)}: ${from[client]}`).join(", ");
    lines.push(`${pin.id}  (${pin.default} by default)`);
    if (usable.length > 0) lines.push(`  ${states(pin.state)}`);
    if (pin.repository !== undefined) {
      lines.push(`  In this repository: ${pin.repository.entry === null ? "no entry" : `entry ${pin.repository.entry}`}${usable.length === 0 ? "" : `. ${states(pin.repository.state)}`}`);
    }
    lines.push(`  ${pin.text}`, "");
  }
  if (result.tools.length === 0) lines.push("No AI tool uses Board yet. Register one with `faber-board mcp register --help`.");
  for (const tool of result.tools) {
    if (tool.problem !== undefined) lines.push(`${clientName(tool.client)}: ${tool.problem}`);
    else lines.push(`${clientName(tool.client)}: ${tool.block.characters === 0 ? "no block" : `block of ${tool.block.characters} characters, about ${tool.block.approximateTokens} tokens`} in ${tool.file}`);
    if (tool.refresh !== null) lines.push(`  Old pin text. Refresh it with: ${tool.refresh}`);
  }
  if (result.repository !== undefined) {
    lines.push(`Repository: ${result.repository.file}`);
    if (result.repository.refresh !== null) lines.push(`  Old pin text. Refresh it with: ${result.repository.refresh}`);
    if (result.repository.claudeImport !== null) lines.push(result.repository.claudeImport);
  }
  return lines.join("\n");
}

export function formatPinOutcomes(results: readonly PinOutcome[], withLines = false): readonly string[] {
  return results.flatMap((result) => {
    const name = result.client === null ? "Repository" : clientName(result.client);
    if (result.status === "failed") {
      return [`${name}: failed for ${result.file}. ${result.error ?? ""}`, ...(result.retry === undefined || result.retry === "" ? [] : [`  Retry with: ${result.retry}`])];
    }
    const changes = withLines ? [...result.removed.map((line) => `  - ${line}`), ...result.added.map((line) => `  + ${line}`)] : [];
    const on = result.client === null ? "" : ` (pins on: ${result.on.join(", ") || "none"})`;
    return [`${name}: ${result.status}, ${result.file}${on}`, ...changes];
  });
}

export function formatPinsChange(result: PinsChangeResult): string {
  return [
    ...(result.preview ? ["Preview: nothing is written.", ""] : []),
    ...formatPinOutcomes(result.results, result.preview),
    ...(result.claudeImport === null ? [] : ["", result.claudeImport]),
    ...(result.results.some((entry) => entry.status === "changed") ? ["", "New sessions of the tool use the change."] : []),
  ].join("\n");
}

export function pinsFailed(results: readonly PinOutcome[]): boolean {
  return results.some((result) => result.status === "failed");
}

