import { BoardError } from "./errors.js";
import {
  CANONICAL_STAGES,
  LINK_KINDS,
  type CanonicalStage,
  type StageFilter,
  type CardType,
  type LinkKind,
  type ProviderKind,
  type StageMapping,
} from "./types.js";

/**
 * Boundary validation and stage-mapping helpers for @fabersep/board (ERR-05, SEC-04, FR-01).
 */

export const DEFAULT_CARD_LIST_LIMIT = 50;
export const MAX_CARD_LIST_LIMIT = 200;

const STAGE_SET = new Set<string>(CANONICAL_STAGES);
const LINK_KIND_SET = new Set<string>(LINK_KINDS);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const SAFE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SQLITE_PROJECT_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function validateSqliteProjectKey(raw: string): string {
  if (raw.length === 0 || !SQLITE_PROJECT_KEY_RE.test(raw)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid project key "${raw}". Use 1 to 64 characters starting with a letter or digit, followed by letters, digits, dots, underscores or hyphens (for example, DEMO or my-app).`,
    });
  }
  return raw;
}

export function validateCardKey(raw: string): string {
  if (raw.length === 0 || !SAFE_KEY_RE.test(raw)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid card key "${raw}".`,
    });
  }
  return raw;
}

const REPOSITORY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** A GitHub repository as `owner/name`. Accounts managed by a company have an underscore in their name. */
export function isRepositoryName(value: string): boolean {
  return REPOSITORY_RE.test(value);
}

export function validateTitle(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Card title must not be blank.",
    });
  }
  if (trimmed.length > 500) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Card title must be at most 500 characters.",
    });
  }
  return trimmed;
}

export function validateStage(raw: string): CanonicalStage {
  const normalized = raw.trim().toLowerCase();
  if (!STAGE_SET.has(normalized)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Unknown stage "${raw}". Valid stages: ${CANONICAL_STAGES.join(", ")}.`,
    });
  }
  return normalized as CanonicalStage;
}

export function validateStageFilter(raw: string): StageFilter {
  return raw.trim().toLowerCase() === "unmapped" ? "unmapped" : validateStage(raw);
}

export function validateOffset(value: number | undefined): number {
  if (value === undefined) {
    return 0;
  }
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid offset "${String(value)}". Expected an integer of 0 or more.`,
    });
  }
  return value;
}

export function validateCardType(raw: string): CardType {
  const normalized = raw.trim().toLowerCase();
  if (normalized === "task" || normalized === "epic") {
    return normalized;
  }
  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Invalid card type "${raw}". Expected "task" or "epic".`,
  });
}

export function validatePriority(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 5) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid priority "${String(value)}". Priority must be an integer between 1 and 5.`,
    });
  }
  return value;
}

export function validatePositiveInt(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid ${fieldName} "${String(value)}". Expected a positive integer.`,
    });
  }
  return value;
}

export function validateLimit(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_CARD_LIST_LIMIT;
  }
  if (!Number.isInteger(value) || value < 1 || value > MAX_CARD_LIST_LIMIT) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid limit "${String(value)}". Expected an integer between 1 and ${MAX_CARD_LIST_LIMIT}.`,
    });
  }
  return value;
}

export function validateLabels(labels: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of labels) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: "Labels must not be blank.",
      });
    }
    if (trimmed.length > 100) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Label "${trimmed.slice(0, 32)}..." exceeds maximum length of 100 characters.`,
      });
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      cleaned.push(trimmed);
    }
  }
  return cleaned;
}

export function validateIsoDateOrTimestamp(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!ISO_DATE_RE.test(trimmed)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid ${fieldName} "${value}". Expected ISO-8601 date (YYYY-MM-DD) or timestamp.`,
    });
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid ${fieldName} "${value}". Date value is not calendar-valid.`,
    });
  }
  return trimmed;
}

export function validateLinkKind(raw: string): LinkKind {
  const normalized = raw.trim().toLowerCase();
  if (!LINK_KIND_SET.has(normalized)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid link kind "${raw}". Valid kinds: ${LINK_KINDS.join(", ")}.`,
    });
  }
  return normalized as LinkKind;
}

export function validateLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid link URL "${raw}". Expected an absolute http or https URL.`,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Unsupported link URL protocol "${parsed.protocol}". Expected http: or https:.`,
    });
  }
  return parsed.toString();
}

export function validateCommentBody(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Comment body must not be blank.",
    });
  }
  return trimmed;
}

export function resolveColumnForStage(stage: CanonicalStage, stageMapping: StageMapping): string {
  const mapped = stageMapping[stage];
  if (mapped === undefined || mapped.trim().length === 0) {
    const configured = CANONICAL_STAGES.filter((s) => {
      const col = stageMapping[s];
      return col !== undefined && col.trim().length > 0;
    });
    const listText = configured.length > 0 ? configured.join(", ") : "none";
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Stage "${stage}" is not mapped in the active board configuration. Configured stages: ${listText}.`,
    });
  }
  return mapped;
}

export function resolveStageForColumn(
  nativeColumn: string,
  stageMapping: StageMapping,
): CanonicalStage | null {
  for (const stage of CANONICAL_STAGES) {
    if (stageMapping[stage] === nativeColumn) {
      return stage;
    }
  }
  return null;
}

export function getOwnershipBoundaryText(provider: ProviderKind, identity: string): string {
  if (provider === "sqlite") {
    return `Ownership follows the configured local SQLite profile identity ("${identity}"). Sessions sharing this identity can resume active work by key without a separate lock.`;
  }
  return `Ownership follows the authenticated native provider account ("${identity}"). Every client using this account owns its tasks together, without a separate lock per client. Assignment is best-effort: Board checks before and after writing but cannot guarantee exclusive starts.`;
}
