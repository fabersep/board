import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { BoardError } from "../domain/errors.js";
import type { AccessMode } from "../domain/types.js";

/**
 * Explicit MCP client registration (FR-03, AC-11, AC-12).
 *
 * Only the clients the user selects receive a `faber-board` stdio entry. Every
 * other entry and setting in their configuration is preserved. A file that cannot
 * be parsed is never rewritten. Preview computes the same change without writing.
 * Entries contain no credentials: only the command, its arguments and, when set,
 * the Board home directory.
 */

export const MCP_CLIENTS = ["claude-code", "codex", "antigravity"] as const;
export type McpClientKind = (typeof MCP_CLIENTS)[number];
export const MCP_ENTRY_NAME = "faber-board";

export interface McpEntry {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface ClientRegistration {
  readonly client: McpClientKind;
  readonly file: string;
  /** create: new file; add: new entry in an existing file; update: replaces Board's own entry. */
  readonly action: "create" | "add" | "update";
  readonly entry: McpEntry;
  readonly written: boolean;
}

export interface RegisterOptions {
  readonly clients: readonly McpClientKind[];
  readonly profileName: string;
  readonly access: AccessMode;
  readonly preview?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly homedir?: string;
}

export function parseMcpClient(raw: string): McpClientKind {
  const value = raw.trim().toLowerCase();
  if ((MCP_CLIENTS as readonly string[]).includes(value)) return value as McpClientKind;
  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Unsupported MCP client "${raw}". Supported clients: ${MCP_CLIENTS.join(", ")}.`,
  });
}

function home(options: RegisterOptions): string {
  const env = options.env ?? process.env;
  return options.homedir ?? env["HOME"] ?? env["USERPROFILE"] ?? os.homedir();
}

export function clientConfigFile(client: McpClientKind, options: RegisterOptions): string {
  const env = options.env ?? process.env;
  const h = home(options);
  switch (client) {
    case "claude-code":
      return path.join(h, ".claude.json");
    case "codex":
      return path.join(env["CODEX_HOME"]?.trim() || path.join(h, ".codex"), "config.toml");
    case "antigravity":
      return path.join(h, ".gemini", "config", "mcp_config.json");
  }
}

/** Absolute Node and CLI paths, so clients started without the user's shell PATH still work. */
export function boardMcpEntry(options: RegisterOptions): McpEntry {
  const env = options.env ?? process.env;
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "cli.js");
  const boardHome = env["FABER_BOARD_HOME"]?.trim();
  return {
    command: process.execPath,
    args: [path.resolve(cli), "mcp", "--profile", options.profileName, "--access", options.access],
    env: boardHome !== undefined && boardHome.length > 0 ? { FABER_BOARD_HOME: path.resolve(boardHome) } : {},
  };
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (err: unknown) {
    if ((err as { code?: unknown }).code === "ENOENT") return null;
    throw new BoardError({ code: "STORAGE_ERROR", message: `Cannot read MCP client configuration ${file}.`, cause: err });
  }
}

async function writePreservingMode(file: string, content: string): Promise<void> {
  let mode = 0o600;
  try {
    mode = (await fs.stat(file)).mode & 0o777;
  } catch {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  }
  const tmp = `${file}.faber-board-${process.pid}.tmp`;
  await fs.writeFile(tmp, content, { mode, flag: "wx" });
  await fs.rename(tmp, file);
}

// ---- JSON clients (Claude Code, Antigravity): `mcpServers` object ----

function jsonServerEntry(client: McpClientKind, entry: McpEntry): Record<string, unknown> {
  return {
    ...(client === "claude-code" ? { type: "stdio" } : {}),
    command: entry.command,
    args: [...entry.args],
    ...(Object.keys(entry.env).length > 0 ? { env: { ...entry.env } } : {}),
  };
}

function planJson(client: McpClientKind, file: string, existing: string | null, entry: McpEntry): { action: ClientRegistration["action"]; content: string } {
  let root: Record<string, unknown> = {};
  if (existing !== null && existing.trim().length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existing);
    } catch (err: unknown) {
      throw new BoardError({ code: "CONFIG_INVALID", message: `${file} is not valid JSON. It was left unchanged.`, cause: err });
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new BoardError({ code: "CONFIG_INVALID", message: `${file} does not contain a JSON object. It was left unchanged.` });
    }
    root = parsed as Record<string, unknown>;
  }
  const servers = root["mcpServers"];
  if (servers !== undefined && (typeof servers !== "object" || servers === null || Array.isArray(servers))) {
    throw new BoardError({ code: "CONFIG_INVALID", message: `"mcpServers" in ${file} is not an object. It was left unchanged.` });
  }
  const current = (servers ?? {}) as Record<string, unknown>;
  const action = existing === null ? "create" : MCP_ENTRY_NAME in current ? "update" : "add";
  const next = { ...root, mcpServers: { ...current, [MCP_ENTRY_NAME]: jsonServerEntry(client, entry) } };
  return { action, content: `${JSON.stringify(next, null, 2)}\n` };
}

// ---- TOML client (Codex): `[mcp_servers.faber-board]` table ----

const TABLE_HEADER = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/;

function isBoardTable(name: string): boolean {
  const normalized = name.replace(/\s+/g, "").replace(/"faber-board"/g, "faber-board").replace(/'faber-board'/g, "faber-board");
  return normalized === `mcp_servers.${MCP_ENTRY_NAME}` || normalized.startsWith(`mcp_servers.${MCP_ENTRY_NAME}.`);
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function planToml(existing: string | null, entry: McpEntry): { action: ClientRegistration["action"]; content: string } {
  const lines = existing === null ? [] : existing.split(/\r?\n/);
  const kept: string[] = [];
  let skipping = false;
  let found = false;
  for (const line of lines) {
    const header = TABLE_HEADER.exec(line);
    if (header !== null) {
      skipping = isBoardTable(header[1] ?? "");
      if (skipping) found = true;
    }
    if (!skipping) kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1]?.trim() === "") kept.pop();
  const block = [
    `[mcp_servers.${MCP_ENTRY_NAME}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(", ")}]`,
  ];
  if (Object.keys(entry.env).length > 0) {
    block.push("", `[mcp_servers.${MCP_ENTRY_NAME}.env]`, ...Object.entries(entry.env).map(([k, v]) => `${k} = ${tomlString(v)}`));
  }
  const content = `${[...kept, ...(kept.length > 0 ? [""] : []), ...block].join("\n")}\n`;
  return { action: existing === null ? "create" : found ? "update" : "add", content };
}

/** Register (or preview registering) Board in exactly the selected clients. */
export async function registerMcpClients(options: RegisterOptions): Promise<readonly ClientRegistration[]> {
  const unique = [...new Set(options.clients)];
  const entry = boardMcpEntry(options);
  // Plan every change first, so an unreadable file stops the run before anything is written.
  const plans = [];
  for (const client of unique) {
    const file = clientConfigFile(client, options);
    const existing = await readIfExists(file);
    const plan = client === "codex" ? planToml(existing, entry) : planJson(client, file, existing, entry);
    plans.push({ client, file, ...plan });
  }
  const results: ClientRegistration[] = [];
  for (const plan of plans) {
    if (options.preview !== true) await writePreservingMode(plan.file, plan.content);
    results.push({ client: plan.client, file: plan.file, action: plan.action, entry, written: options.preview !== true });
  }
  return results;
}

export function formatRegistrations(registrations: readonly ClientRegistration[]): string[] {
  if (registrations.length === 0) return ["none selected"];
  return registrations.map(
    (r) => `${r.client}: ${r.written ? "" : "would "}${r.action === "create" ? "create" : r.action === "add" ? "add Board to" : "update Board in"} ${r.file}`,
  );
}
