import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { PathResolverOptions } from "../config/paths.js";
import { readSharedFile, writeSharedFile } from "../config/shared-files.js";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import { clientConfigFile, clientHome, type McpClientKind } from "../mcp/clients.js";
import { blockLines, currentLines, currentStates, isOutdated, pinsOn, readBlock, withBlock, type BlockScope, type PinBlock, type PinState } from "./block.js";
import { PIN_IDS } from "./catalog.js";

/** Where pins are written, and how a change is planned and applied (Feature 06, FR-02, FR-04). */

export type HomeOptions = Pick<PathResolverOptions, "env" | "homedir">;

export interface PinFile {
  /** Null for a repository's `AGENTS.md`. */
  readonly client: McpClientKind | null;
  /** The path shown to the user. */
  readonly file: string;
  /** The file behind a symbolic link, so that writing never replaces the link. */
  readonly target: string;
  readonly block: PinBlock;
}

export interface PinPlan {
  readonly source: PinFile;
  readonly after: string | null;
  readonly on: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: boolean;
}

export interface PinOutcome {
  readonly client: McpClientKind | null;
  readonly file: string;
  readonly status: "changed" | "unchanged" | "would change" | "failed";
  readonly on: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly error?: string;
  readonly retry?: string;
}

export function globalPinFile(client: McpClientKind, options: HomeOptions = {}): string {
  const home = clientHome(options);
  switch (client) {
    case "claude-code":
      return path.join(home, ".claude", "CLAUDE.md");
    case "codex":
      // The folder that client registration uses, which respects CODEX_HOME.
      return path.join(path.dirname(clientConfigFile("codex", options)), "AGENTS.md");
    case "antigravity":
      return path.join(home, ".gemini", "GEMINI.md");
  }
}

async function realFile(file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch (err: unknown) {
    // A missing file is created below its nearest real folder. A dangling link is found and refused by the read.
    if ((err as { code?: unknown }).code === "ENOENT") {
      const folder = path.dirname(file);
      return folder === file ? file : path.join(await realFile(folder), path.basename(file));
    }
    throw new BoardError({ code: "STORAGE_ERROR", message: `Cannot read ${file}.`, cause: err });
  }
}

async function openPinFile(client: McpClientKind | null, file: string, scope: BlockScope, target: string): Promise<PinFile> {
  return { client, file, target, block: readBlock(file, scope, await readSharedFile(target)) };
}

export async function openGlobalPins(client: McpClientKind, options: HomeOptions = {}): Promise<PinFile> {
  const file = globalPinFile(client, options);
  return openPinFile(client, file, "global", await realFile(file));
}

/** The root of the Git repository that holds the folder; anything else is refused. */
export async function findRepository(folder: string): Promise<string> {
  const refused = new BoardError({
    code: "INVALID_ARGUMENT",
    message: `${path.resolve(folder)} is not a folder in a Git repository. Give --repo the path of a repository. Nothing was changed.`,
  });
  let current: string;
  try {
    current = await fs.realpath(folder);
    if (!(await fs.stat(current)).isDirectory()) throw refused;
  } catch {
    throw refused;
  }
  while (true) {
    if (await fs.stat(path.join(current, ".git")).then(() => true, () => false)) return current;
    const parent = path.dirname(current);
    if (parent === current) throw refused;
    current = parent;
  }
}

export async function openRepositoryPins(root: string): Promise<PinFile> {
  const file = path.join(root, "AGENTS.md");
  const target = await realFile(file);
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new BoardError({ code: "CONFIG_INVALID", message: `${file} links to a file outside the repository. It was left unchanged.` });
  }
  return openPinFile(null, file, "repository", target);
}

/** Claude Code reads CLAUDE.md, so AGENTS.md counts only when it is imported or linked there. */
export async function claudeReadsAgents(root: string): Promise<boolean> {
  const agents = await realFile(path.join(root, "AGENTS.md"));
  for (const [file, reference] of [["CLAUDE.md", /(^|\s)@(\.\/)?AGENTS\.md(?![\w/-])/], [path.join(".claude", "CLAUDE.md"), /(^|\s)@\.\.\/AGENTS\.md(?![\w/-])/]] as const) {
    const target = await realFile(path.join(root, file));
    if (target === agents) return true;
    const text = await fs.readFile(target, "utf8").catch(() => "");
    if (reference.test(text)) return true;
  }
  return false;
}

export function planPins(source: PinFile, states: ReadonlyMap<string, PinState>): PinPlan {
  const before = currentLines(source.block);
  const lines = blockLines(source.block, states);
  const after = withBlock(source.block, lines);
  return {
    source,
    after,
    on: [...states].filter(([, state]) => state === "on").map(([id]) => id),
    added: lines.filter((line) => !before.includes(line)),
    removed: before.filter((line) => !lines.includes(line)),
    changed: after !== source.block.content,
  };
}

/** Plan a global block that holds exactly these pins. */
export function planGlobalPins(source: PinFile, on: Iterable<string>): PinPlan {
  const wanted = new Set(on);
  const order = [...PIN_IDS.filter((id) => wanted.has(id)), ...[...wanted].filter((id) => !PIN_IDS.includes(id))];
  return planPins(source, new Map(order.map((id) => [id, "on"])));
}

/** Plan a change of single entries; the other entries stay and old text is refreshed. */
export function planEntries(source: PinFile, ids: readonly string[], state: PinState | null): PinPlan {
  const states = new Map(currentStates(source.block));
  for (const id of ids) {
    if (state === null) states.delete(id);
    else states.set(id, state);
  }
  return planPins(source, states);
}

/** The command that brings a global block to the planned state. */
export function retryCommand(plan: PinPlan): string {
  const client = plan.source.client;
  if (plan.on.length === 0) return `faber-board pins off all --client ${client}`;
  const known = plan.on.filter((id) => PIN_IDS.includes(id));
  const off = [...pinsOn(plan.source.block)].filter((id) => PIN_IDS.includes(id) && !known.includes(id));
  return [
    ...(known.length === 0 ? [] : [`faber-board pins on ${known.join(" ")} --client ${client}`]),
    ...(off.length === 0 ? [] : [`faber-board pins off ${off.join(" ")} --client ${client}`]),
  ].join(" && ");
}

export async function applyPins(plan: PinPlan, preview = false): Promise<PinOutcome> {
  const { source } = plan;
  const outcome = { client: source.client, file: source.file, on: plan.on, added: plan.added, removed: plan.removed };
  if (!plan.changed || plan.after === null) return { ...outcome, status: "unchanged" };
  if (preview) return { ...outcome, status: "would change" };
  try {
    if (await realFile(source.file) !== source.target) {
      throw new BoardError({ code: "CONFLICT", message: `${source.file} now leads to another file, and was left as it is. Try again.` });
    }
    // Two tools can share one file through a link; the first write already did the work.
    if (await readSharedFile(source.target) === plan.after) return { ...outcome, status: "unchanged" };
    // Repository files are shared, so a new one gets the usual mode.
    await writeSharedFile(source.target, plan.after, source.block.content, source.client === null ? 0o644 : 0o600);
    return { ...outcome, status: "changed" };
  } catch (err: unknown) {
    return { ...outcome, status: "failed", error: getErrorMessage(err), ...(source.client === null ? {} : { retry: retryCommand(plan) }) };
  }
}

/** Quote a path for the user's shell, so that nothing in it can run. */
function shellQuote(value: string): string {
  return process.platform === "win32" ? `"${value}"` : `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The command that refreshes old text, or null when the block is current. */
export function refreshCommand(source: PinFile): string | null {
  if (!isOutdated(source.block)) return null;
  const states = [...currentStates(source.block)].filter(([id]) => PIN_IDS.includes(id));
  // Any change rewrites the whole block, so repeating one entry is enough.
  const [id, state] = states[0] ?? [];
  if (id === undefined || state === undefined) return null;
  const scope = source.client === null ? `--repo ${shellQuote(path.dirname(source.file))}` : `--client ${source.client}`;
  return `faber-board pins ${state} ${id} ${scope}`;
}
