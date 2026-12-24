import {
  damagedBlockError,
  EMPTY_METADATA,
  FENCE_CLOSE,
  FENCE_OPEN,
  metadataPayload,
  parseBlockJson,
  readMetadata,
  renderBlock,
  type FallbackMetadata,
} from "../fallback-block.js";
import { escapeHtml, htmlToText, isFormatted, splitFormatted, textToHtml, toPlainText } from "./rich-text.js";

/**
 * Visible fenced `faber-board` block preserving descriptive fields Vikunja has no
 * native field for (FR-02, AC-05, AC-07, AC-08, AC-09).
 *
 * Only descriptive fields are read (type, model, effort, typed links). Access,
 * ownership and stage are never taken from prose or metadata (AC-06).
 */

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
  const record = parseBlockJson(trimmed.slice(0, -FENCE_CLOSE.length));
  const metadata = record === null ? null : readMetadata(record);
  if (metadata === null) {
    return { status: "malformed", ...parts, rawBlock };
  }
  return { status: "valid", ...parts, metadata };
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
  const payload = metadataPayload(metadata);
  if (Object.keys(payload).length === 0) return text;
  const block = renderBlock(payload);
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
      throw damagedBlockError("Vikunja");
    }
    return joinBlock(stored, current.rawBlock);
  }
  const previous = current.status === "valid" ? current.metadata : EMPTY_METADATA;
  const next = change.metadata !== undefined ? change.metadata(previous) : previous;
  return renderDescription(stored, next);
}
