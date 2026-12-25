import { BoardError } from "../domain/errors.js";
import { LINK_KINDS, type CardType, type LinkKind } from "../domain/types.js";

/**
 * Content of the visible fenced `faber-board` block that remote providers keep at the end
 * of a description for fields the service has no native field for (FR-02, AC-05, AC-07).
 *
 * Only descriptive fields are read. Access, ownership and stage are never taken from prose
 * or metadata (AC-06). How the block is embedded in the text belongs to each provider.
 */

export const FENCE_OPEN = "```faber-board";
export const FENCE_CLOSE = "```";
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

/** Fields of a parsed block, or null when any of them is invalid. */
export function readMetadata(rec: Record<string, unknown>): FallbackMetadata | null {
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

/** The JSON object inside a block, or null when it is not one. */
export function parseBlockJson(json: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
}

/** Fields worth storing; empty for a plain task. */
export function metadataPayload(metadata: FallbackMetadata): Record<string, unknown> {
  return {
    ...(metadata.type === "epic" ? { type: "epic" } : {}),
    ...(metadata.model !== null ? { model: metadata.model } : {}),
    ...(metadata.effort !== null ? { effort: metadata.effort } : {}),
    ...(metadata.links.length > 0 ? { links: metadata.links } : {}),
    ...(metadata.createdBy !== null ? { createdBy: metadata.createdBy } : {}),
  };
}

export function renderBlock(payload: Record<string, unknown>): string {
  return `${FENCE_OPEN}\n${JSON.stringify(payload, null, 2)}\n${FENCE_CLOSE}`;
}

export function damagedBlockError(place: string): BoardError {
  return new BoardError({
    code: "CONFLICT",
    message: `The card's faber-board metadata block is damaged. Board will not overwrite it; fix or remove the block in ${place} first.`,
  });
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
