import { BoardError } from "../../domain/errors.js";
import { LINK_KINDS, type CardType, type LinkKind } from "../../domain/types.js";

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
}

export type ParsedDescription =
  | { readonly status: "none"; readonly prose: string }
  | { readonly status: "valid"; readonly prose: string; readonly metadata: FallbackMetadata }
  | { readonly status: "malformed"; readonly prose: string; readonly rawBlock: string };

export const EMPTY_METADATA: FallbackMetadata = { type: "task", model: null, effort: null, links: [] };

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
  if ((type !== "task" && type !== "epic") || model === undefined || effort === undefined || links === undefined) {
    return null;
  }
  return { type, model, effort, links };
}

/** Split a native description into human prose and the trailing fallback block. */
export function parseDescription(description: string): ParsedDescription {
  const start = description.lastIndexOf(FENCE_OPEN);
  if (start === -1) {
    return { status: "none", prose: description };
  }
  const prose = description.slice(0, start).replace(/\s+$/, "");
  const rawBlock = description.slice(start);
  const body = rawBlock.slice(FENCE_OPEN.length);
  const trimmed = body.replace(/\s+$/, "");
  if (!trimmed.endsWith(FENCE_CLOSE)) {
    return { status: "malformed", prose, rawBlock };
  }
  const metadata = parseMetadataJson(trimmed.slice(0, -FENCE_CLOSE.length));
  if (metadata === null) {
    return { status: "malformed", prose, rawBlock };
  }
  return { status: "valid", prose, metadata };
}

function isEmpty(metadata: FallbackMetadata): boolean {
  return metadata.type === "task" && metadata.model === null && metadata.effort === null && metadata.links.length === 0;
}

/** Render prose plus a block; an empty block is omitted so plain tasks stay plain. */
export function renderDescription(prose: string, metadata: FallbackMetadata): string {
  const text = prose.replace(/\s+$/, "");
  if (isEmpty(metadata)) {
    return text;
  }
  const payload: Record<string, unknown> = {};
  if (metadata.type === "epic") payload["type"] = "epic";
  if (metadata.model !== null) payload["model"] = metadata.model;
  if (metadata.effort !== null) payload["effort"] = metadata.effort;
  if (metadata.links.length > 0) payload["links"] = metadata.links;
  const block = `${FENCE_OPEN}\n${JSON.stringify(payload, null, 2)}\n${FENCE_CLOSE}`;
  return text.length > 0 ? `${text}\n\n${block}` : block;
}

/**
 * Compute the next stored description. Prose-only edits keep a damaged block verbatim;
 * metadata changes on a damaged block are refused (AC-09).
 */
export function updateDescription(
  current: ParsedDescription,
  change: { readonly prose?: string; readonly metadata?: (prev: FallbackMetadata) => FallbackMetadata },
): string {
  const prose = change.prose ?? current.prose;
  if (current.status === "malformed") {
    if (change.metadata !== undefined) {
      throw new BoardError({
        code: "CONFLICT",
        message:
          "The card's faber-board metadata block is damaged. Board will not overwrite it; fix or remove the block in Vikunja first.",
      });
    }
    const text = prose.replace(/\s+$/, "");
    return text.length > 0 ? `${text}\n\n${current.rawBlock}` : current.rawBlock;
  }
  const previous = current.status === "valid" ? current.metadata : EMPTY_METADATA;
  const next = change.metadata !== undefined ? change.metadata(previous) : previous;
  return renderDescription(prose, next);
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
