import { BoardError } from "../../domain/errors.js";
import { LINK_KINDS, type CardType, type LinkKind } from "../../domain/types.js";
import { escapeHtml, htmlToText, isFormatted, splitFormatted, textToHtml, toPlainText } from "./rich-text.js";

/**
 * Visible fenced `faber-board` block preserving descriptive fields Vikunja has no
 * native field for (FR-02, AC-05, AC-07, AC-08, AC-09).
 *
 * Only descriptive fields are read (type, model, effort, typed links). Access,
 * ownership and stage are never taken from prose or metadata (AC-06).
 */

const FENCE_OPEN = "```faber-board";
const FENCE_CLOSE = "```";
const LINK_KIND_SET = new Set<string>(LINK_KINDS);

export interface StoredLink {
  readonly id: string;
  readonly kind: LinkKind;
  readonly url: string;
  readonly label: string;
  readonly createdAt: string;
}

export interface FallbackMetadata {
  readonly type: CardType;
  readonly model: string | null;
  readonly effort: string | null;
  readonly links: readonly StoredLink[];
  /** Signature of the agent that created the card. */
  readonly createdBy: string | null;
}

interface DescriptionParts {
  /** The description exactly as stored. */
  readonly raw: string;
  /** The prose as stored, without the fallback block; may hold formatting. */
  readonly stored: string;
  /** The prose as callers read it. */
  readonly prose: string;
}

export type ParsedDescription = DescriptionParts &
  (
    | { readonly status: "none" }
    | { readonly status: "valid"; readonly metadata: FallbackMetadata }
    | { readonly status: "malformed"; readonly rawBlock: string }
  );

export const EMPTY_METADATA: FallbackMetadata = { type: "task", model: null, effort: null, links: [], createdBy: null };

function optionalString(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function parseLinks(value: unknown): readonly StoredLink[] | undefined {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return undefined;
  }
  const links: StoredLink[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "object" || item === null) {
      return undefined;
    }
    const rec = item as Record<string, unknown>;
    const { id, kind, url, label, createdAt } = rec;
    if (
      typeof id !== "string" ||
      typeof kind !== "string" ||
      !LINK_KIND_SET.has(kind) ||
      typeof url !== "string" ||
      typeof createdAt !== "string"
    ) {
      return undefined;
    }
    links.push({ id, kind: kind as LinkKind, url, label: typeof label === "string" ? label : "", createdAt });
  }
  return links;
}

function parseMetadataJson(json: string): FallbackMetadata | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  const type = rec["type"] === undefined ? "task" : rec["type"];
  const model = optionalString(rec["model"]);
  const effort = optionalString(rec["effort"]);
  const links = parseLinks(rec["links"]);
  const createdBy = optionalString(rec["createdBy"]);
  if ((type !== "task" && type !== "epic") || model === undefined || effort === undefined || links === undefined || createdBy === undefined) {
    return null;
  }
  return { type, model, effort, links, createdBy };
}

/**
 * Split a native description into human prose and the trailing fallback block. The
 * block is read both as plain text and after Vikunja's editor saved it as HTML.
 */
export function parseDescription(raw: string): ParsedDescription {
  const start = raw.lastIndexOf(FENCE_OPEN);
  if (start === -1) {
    return { status: "none", raw, stored: raw, prose: toPlainText(raw) };
  }
  // The editor saves the whole card as HTML; a damaged plain block may also follow HTML prose.
  const formatted = isFormatted(raw) || isFormatted(raw.slice(0, start));
  const { head: stored, tail: rawBlock } = formatted
    ? splitFormatted(raw, start)
    : { head: raw.slice(0, start).replace(/\s+$/, ""), tail: raw.slice(start) };
  const parts = { raw, stored, prose: toPlainText(stored).replace(/\s+$/, "") };
  // Without reopened tags the block is plain text and is read verbatim.
  const block = rawBlock.startsWith("<") ? htmlToText(rawBlock) : rawBlock;
  const body = block.slice(FENCE_OPEN.length);
  const trimmed = body.replace(/\s+$/, "");
  if (!block.startsWith(FENCE_OPEN) || !trimmed.endsWith(FENCE_CLOSE)) {
    return { status: "malformed", ...parts, rawBlock };
  }
  const metadata = parseMetadataJson(trimmed.slice(0, -FENCE_CLOSE.length));
  if (metadata === null) {
    return { status: "malformed", ...parts, rawBlock };
  }
  return { status: "valid", ...parts, metadata };
}

function isEmpty(metadata: FallbackMetadata): boolean {
  return metadata.type === "task" && metadata.model === null && metadata.effort === null && metadata.links.length === 0 && metadata.createdBy === null;
}

function joinBlock(stored: string, block: string): string {
  if (stored.length === 0) return block;
  return block.startsWith("<") ? `${stored}${block}` : `${stored}\n\n${block}`;
}

/**
 * Render stored prose plus a block in the prose's own format; an empty block is
 * omitted so plain tasks stay plain.
 */
export function renderDescription(stored: string, metadata: FallbackMetadata): string {
  const text = stored.replace(/\s+$/, "");
  if (isEmpty(metadata)) {
    return text;
  }
  const payload: Record<string, unknown> = {};
  if (metadata.type === "epic") payload["type"] = "epic";
  if (metadata.model !== null) payload["model"] = metadata.model;
  if (metadata.effort !== null) payload["effort"] = metadata.effort;
  if (metadata.links.length > 0) payload["links"] = metadata.links;
  if (metadata.createdBy !== null) payload["createdBy"] = metadata.createdBy;
  const block = `${FENCE_OPEN}\n${JSON.stringify(payload, null, 2)}\n${FENCE_CLOSE}`;
  // A code block keeps the lines when Vikunja's editor saves the card again.
  return joinBlock(text, text === "" || isFormatted(text) ? `<pre><code>${escapeHtml(block)}</code></pre>` : block);
}

/** True when the new prose differs from what callers currently read. */
export function changesProse(current: ParsedDescription, prose: string): boolean {
  const comparable = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  return comparable(prose) !== comparable(current.prose);
}

/**
 * Compute the next stored description. Without a change the stored text is kept as it
 * is. Prose-only edits keep a damaged block verbatim; metadata changes on a damaged
 * block are refused (AC-09).
 */
export function updateDescription(
  current: ParsedDescription,
  change: { readonly prose?: string; readonly metadata?: (prev: FallbackMetadata) => FallbackMetadata },
): string {
  const prose = change.prose !== undefined && changesProse(current, change.prose) ? change.prose : undefined;
  if (prose === undefined && change.metadata === undefined) {
    return current.raw;
  }
  const stored = prose === undefined ? current.stored : textToHtml(prose.replace(/\s+$/, ""));
  if (current.status === "malformed") {
    if (change.metadata !== undefined) {
      throw new BoardError({
        code: "CONFLICT",
        message:
          "The card's faber-board metadata block is damaged. Board will not overwrite it; fix or remove the block in Vikunja first.",
      });
    }
    return joinBlock(stored, current.rawBlock);
  }
  const previous = current.status === "valid" ? current.metadata : EMPTY_METADATA;
  const next = change.metadata !== undefined ? change.metadata(previous) : previous;
  return renderDescription(stored, next);
}

/** Reject prose that would itself open a fallback block (only Board writes it). */
export function assertProseHasNoBlock(prose: string): void {
  if (prose.includes(FENCE_OPEN)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Descriptions cannot contain a faber-board metadata block; Board manages that block itself.",
    });
  }
}
