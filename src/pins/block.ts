import { BoardError } from "../domain/errors.js";
import { PACKAGE_VERSION } from "../version.js";
import { PINS } from "./catalog.js";

/**
 * The marked block that holds the pins in an instruction file (Feature 06, FR-02). The
 * block is the only record of which pins are on. Text outside it is never changed.
 */

export const BLOCK_START = "<!-- faber-board:pins:start -->";
export const BLOCK_END = "<!-- faber-board:pins:end -->";

const HEADING = /^FaberSEP Board pins \(@fabersep\/board [^)\s]+\)$/;
const ENTRY = /^- \[([a-z0-9-]+)\] (.*)$/;
const OVERRIDE_NOTE =
  "A repository's `AGENTS.md` can have its own Board pins block. For each pin named there, the repository's entry counts. All other pins stay as they are here.";
const FAILURE_NOTE =
  "When a Board write fails or warns of an assignment conflict, stop at that step and tell the user the card's real state. When the board does not have the stage, leave the card where it is and say so.";

export type BlockScope = "global" | "repository";
export type PinState = "on" | "off";

export interface PinBlock {
  readonly scope: BlockScope;
  /** The whole file, or null when it does not exist. */
  readonly content: string | null;
  /** Where the block is in the content, or null without a block. */
  readonly range: readonly [start: number, end: number] | null;
  /** Entry text by pin ID, as written in the file. */
  readonly entries: ReadonlyMap<string, string>;
}

/** The start of an `off` entry never changes, so blocks of older versions stay readable. */
const OFF_PREFIX = "The global Board pin `";

function offText(id: string): string {
  return `${OFF_PREFIX}${id}\` does not apply in this repository.`;
}

function entryState(text: string): PinState {
  return text.startsWith(OFF_PREFIX) ? "off" : "on";
}

/** Where the marker fills a whole line. A marker quoted inside a sentence is the user's own text. */
function markerLines(text: string, marker: string): readonly number[] {
  return [...text.matchAll(new RegExp(`^${marker}[ \\t]*\\r?$`, "gm"))].map((match) => match.index);
}

export function readBlock(file: string, scope: BlockScope, content: string | null): PinBlock {
  const text = content ?? "";
  const starts = markerLines(text, BLOCK_START);
  const ends = markerLines(text, BLOCK_END);
  if (starts.length === 0 && ends.length === 0) return { scope, content, range: null, entries: new Map() };
  const [start = -1] = starts;
  const [end = -1] = ends;
  if (starts.length !== 1 || ends.length !== 1 || end < start) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `The Board pins block in ${file} is damaged or appears twice. The file was left unchanged. Keep one "${BLOCK_START}" line and one "${BLOCK_END}" line after it, or delete the block, then try again.`,
    });
  }
  const entries = new Map<string, string>();
  for (const line of text.slice(start, end).split(/\r?\n/)) {
    const entry = ENTRY.exec(line.trim());
    if (entry !== null) entries.set(entry[1] ?? "", entry[2] ?? "");
  }
  return { scope, content, range: [start, end + BLOCK_END.length], entries };
}

/** Pins that the block turns on, including ones that this version does not know. */
export function pinsOn(block: PinBlock): ReadonlySet<string> {
  return new Set([...block.entries].filter(([, text]) => entryState(text) === "on").map(([id]) => id));
}

/** The lines of a block with these entries and current texts. Unknown entries keep their text. */
export function blockLines(block: PinBlock, states: ReadonlyMap<string, PinState>): readonly string[] {
  if (states.size === 0) return [];
  const known = PINS.filter((pin) => states.has(pin.id)).map((pin) => `- [${pin.id}] ${states.get(pin.id) === "on" ? pin.text : offText(pin.id)}`);
  const unknown = [...states.keys()].filter((id) => !PINS.some((pin) => pin.id === id)).map((id) => `- [${id}] ${block.entries.get(id) ?? ""}`);
  return [
    BLOCK_START,
    `FaberSEP Board pins (@fabersep/board ${PACKAGE_VERSION})`,
    ...(block.scope === "global" ? [OVERRIDE_NOTE] : []),
    ...([...states.values()].includes("on") ? [FAILURE_NOTE] : []),
    ...known,
    ...unknown,
    BLOCK_END,
  ];
}

export function currentLines(block: PinBlock): readonly string[] {
  return block.range === null ? [] : (block.content ?? "").slice(...block.range).split(/\r?\n/);
}

export function currentStates(block: PinBlock): ReadonlyMap<string, PinState> {
  return new Map([...block.entries].map(([id, text]) => [id, entryState(text)]));
}

/** Whether the block holds text that this version of Board writes differently. */
export function isOutdated(block: PinBlock): boolean {
  const withoutVersion = (lines: readonly string[]) => lines.filter((line) => !HEADING.test(line)).join("\n");
  return block.range !== null && withoutVersion(currentLines(block)) !== withoutVersion(blockLines(block, currentStates(block)));
}

/** The file with the block replaced, added at the end or removed. Null only when there is still no file. */
export function withBlock(block: PinBlock, lines: readonly string[]): string | null {
  const { content, range } = block;
  const text = content ?? "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const body = lines.join(eol);
  if (range === null) {
    if (lines.length === 0) return content;
    return `${text}${text === "" ? "" : eol}${body}${eol}`;
  }
  const [start, end] = range;
  if (lines.length > 0) return text.slice(0, start) + body + text.slice(end);
  // Undo exactly what adding the block did: the line ending after it and, at the end of the file, the one before it.
  const lineEnding = /^\r?\n/.exec(text.slice(end))?.[0] ?? "";
  const after = text.slice(end + lineEnding.length);
  const before = text.slice(0, start);
  return (after === "" ? before.replace(/\r?\n$/, "") : before) + after;
}
