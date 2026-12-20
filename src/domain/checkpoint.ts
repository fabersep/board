import { BoardError } from "./errors.js";
import {
  CHECK_RESULTS,
  CODE_AVAILABILITIES,
  type CheckpointCheck,
  type CheckpointCode,
  type CheckpointContent,
  type CheckResult,
  type CodeAvailability,
} from "./types.js";

/**
 * Durable session handoff validation (FR-10, ERR-05, SEC-04).
 *
 * A checkpoint is only ever created through the explicit checkpoint option. Ordinary
 * comments may resemble a checkpoint but can never carry the reserved markers.
 */

export const CODE_AVAILABILITY_NOTE =
  "Code availability is reported by the checkpoint author; Board does not verify it.";

const MAX_TEXT_LENGTH = 4000;
const MAX_ITEM_LENGTH = 500;
const MAX_LIST_ITEMS = 50;
const MAX_REF_LENGTH = 255;
const MAX_PHASE_LENGTH = 64;

const RESERVED_MARKER_PATTERNS: readonly RegExp[] = [
  /faber-board:checkpoint/i,
  /```\s*faber-board\b/i,
];

const CHECK_RESULT_SET = new Set<string>(CHECK_RESULTS);
const CODE_AVAILABILITY_SET = new Set<string>(CODE_AVAILABILITIES);
const REF_RE = /^[^\s\u0000-\u001f\u007f]+$/;

/** Raw, untrusted checkpoint fields as supplied by a CLI or MCP caller. */
export interface CheckpointDraft {
  readonly completed?: string;
  readonly checks?: readonly {
    readonly name?: string;
    readonly result?: string;
    readonly detail?: string | null;
  }[];
  readonly remaining?: string;
  readonly nextAction?: string;
  readonly code?: {
    readonly availability?: string;
    readonly branch?: string | null;
    readonly revision?: string | null;
    readonly remoteRef?: string | null;
  };
  readonly phase?: string | null;
  readonly decisions?: readonly string[];
  readonly blockers?: readonly string[];
  readonly evidence?: readonly string[];
}

function invalid(message: string): BoardError {
  return new BoardError({ code: "INVALID_ARGUMENT", message });
}

/** Reject reserved checkpoint markers in any caller-supplied free text (AC-80). */
export function assertNoReservedMarkers(text: string, fieldName: string): void {
  for (const pattern of RESERVED_MARKER_PATTERNS) {
    if (pattern.test(text)) {
      throw invalid(
        `The ${fieldName} contains a reserved checkpoint marker. Use the explicit checkpoint option instead of imitating one.`,
      );
    }
  }
}

function requireText(value: string | undefined, fieldName: string, maxLength: number): string {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) {
    throw invalid(`Checkpoint ${fieldName} is required and must not be blank.`);
  }
  return boundedText(trimmed, fieldName, maxLength);
}

function boundedText(value: string, fieldName: string, maxLength: number): string {
  if (value.length > maxLength) {
    throw invalid(`Checkpoint ${fieldName} must be at most ${maxLength} characters.`);
  }
  assertNoReservedMarkers(value, `checkpoint ${fieldName}`);
  return value;
}

function optionalList(values: readonly string[] | undefined, fieldName: string): readonly string[] {
  if (values === undefined) {
    return [];
  }
  if (values.length > MAX_LIST_ITEMS) {
    throw invalid(`Checkpoint ${fieldName} accepts at most ${MAX_LIST_ITEMS} entries.`);
  }
  return values.map((raw) => requireText(raw, `${fieldName} entry`, MAX_ITEM_LENGTH));
}

function optionalRef(value: string | null | undefined, fieldName: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_REF_LENGTH || !REF_RE.test(trimmed)) {
    throw invalid(
      `Checkpoint ${fieldName} must be a single token without spaces, at most ${MAX_REF_LENGTH} characters.`,
    );
  }
  return trimmed;
}

function validateChecks(raw: CheckpointDraft["checks"]): readonly CheckpointCheck[] {
  if (raw === undefined || raw.length === 0) {
    throw invalid(
      "Checkpoint checks are required. Record each check as passed, failed or skipped (use skipped when nothing ran).",
    );
  }
  if (raw.length > MAX_LIST_ITEMS) {
    throw invalid(`Checkpoint checks accept at most ${MAX_LIST_ITEMS} entries.`);
  }
  return raw.map((check) => {
    const result = (check.result ?? "").trim().toLowerCase();
    if (!CHECK_RESULT_SET.has(result)) {
      throw invalid(
        `Invalid check result "${check.result ?? ""}". Expected one of: ${CHECK_RESULTS.join(", ")}.`,
      );
    }
    const name = requireText(check.name, "check name", MAX_ITEM_LENGTH);
    const rawDetail = check.detail ?? "";
    const detail =
      rawDetail.trim().length > 0
        ? boundedText(rawDetail.trim(), "check detail", MAX_ITEM_LENGTH)
        : null;
    return { name, result: result as CheckResult, detail };
  });
}

/**
 * Validate code availability (FR-10): commits need branch and revision; a confirmed
 * remote revision also needs a remote reference. Local edits and unknown/none states
 * may not claim a remote reference, so a PR link cannot imply newer work was pushed.
 */
function validateCode(raw: CheckpointDraft["code"]): CheckpointCode {
  const availabilityRaw = (raw?.availability ?? "").trim().toLowerCase();
  if (!CODE_AVAILABILITY_SET.has(availabilityRaw)) {
    throw invalid(
      `Checkpoint code availability is required. Expected one of: ${CODE_AVAILABILITIES.join(", ")}.`,
    );
  }
  const availability = availabilityRaw as CodeAvailability;
  const branch = optionalRef(raw?.branch, "branch");
  const revision = optionalRef(raw?.revision, "revision");
  const remoteRef = optionalRef(raw?.remoteRef, "remote reference");

  if (availability === "none" || availability === "unknown") {
    if (branch !== null || revision !== null || remoteRef !== null) {
      throw invalid(
        `Code availability "${availability}" cannot include a branch, revision or remote reference.`,
      );
    }
  }
  if (availability === "local_edits" && remoteRef !== null) {
    throw invalid(
      'Code availability "local_edits" cannot include a remote reference; unpushed edits are not remote work.',
    );
  }
  if (availability === "local_commit") {
    if (branch === null || revision === null) {
      throw invalid('Code availability "local_commit" requires both --branch and --revision.');
    }
    if (remoteRef !== null) {
      throw invalid(
        'Code availability "local_commit" cannot include a remote reference; use "remote" once publication is confirmed.',
      );
    }
  }
  if (availability === "remote" && (branch === null || revision === null || remoteRef === null)) {
    throw invalid('Code availability "remote" requires --branch, --revision and --remote-ref.');
  }

  return { availability, branch, revision, remoteRef };
}

/** Validate an untrusted checkpoint draft into normalized content (FR-10, AC-61). */
export function validateCheckpointDraft(draft: CheckpointDraft): CheckpointContent {
  const completed = requireText(draft.completed, "completed work", MAX_TEXT_LENGTH);
  const checks = validateChecks(draft.checks);
  const remaining = requireText(draft.remaining, "remaining work", MAX_TEXT_LENGTH);
  const nextAction = requireText(draft.nextAction, "next action", MAX_TEXT_LENGTH);
  const code = validateCode(draft.code);
  const rawPhase = draft.phase ?? "";
  const phase =
    rawPhase.trim().length > 0 ? boundedText(rawPhase.trim(), "phase", MAX_PHASE_LENGTH) : null;

  return {
    completed,
    checks,
    remaining,
    nextAction,
    code,
    phase,
    decisions: optionalList(draft.decisions, "decisions"),
    blockers: optionalList(draft.blockers, "blockers"),
    evidence: optionalList(draft.evidence, "evidence"),
  };
}

/**
 * Parse a stored checkpoint payload. Returns null for malformed or tampered rows so
 * readers fall back to the latest valid checkpoint (AC-63, FR-10).
 */
export function parseStoredCheckpoint(raw: string | null): CheckpointContent | null {
  if (raw === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  try {
    return validateCheckpointDraft(parsed as CheckpointDraft);
  } catch {
    // A stored payload that no longer validates is treated as invalid, never as the latest handoff.
    return null;
  }
}

/** One-line summary stored as the comment body so ordinary comment readers see the handoff. */
export function summarizeCheckpoint(content: CheckpointContent): string {
  const phasePart = content.phase !== null ? ` [${content.phase}]` : "";
  return `Checkpoint${phasePart}: next — ${content.nextAction} (code: ${content.code.availability})`;
}
