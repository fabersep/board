import { BoardError } from "../../domain/errors.js";
import { CANONICAL_STAGES, type CanonicalStage, type StageMapping } from "../../domain/types.js";

/**
 * Stages and priorities on GitHub (feature 07, FR-03 and FR-04): fixed labels on open
 * issues, and the reason of a closed one.
 */

const STAGE_PREFIX = "stage:";
const PRIORITY_PREFIX = "priority:";
const MAX_LABEL_LENGTH = 50;
const PRIORITIES = [1, 2, 3, 4, 5] as const;

export type OpenStage = Exclude<CanonicalStage, "done" | "cancelled">;
export type CloseReason = "completed" | "not_planned";

const OPEN_STAGES = CANONICAL_STAGES.filter((stage): stage is OpenStage => stage !== "done" && stage !== "cancelled");

export const stageLabel = (stage: OpenStage): string => `${STAGE_PREFIX}${stage}`;
export const priorityLabel = (priority: number): string => `${PRIORITY_PREFIX}${priority}`;

/** Every label Board needs in the repository. */
export const BOARD_LABELS: readonly string[] = [...OPEN_STAGES.map(stageLabel), ...PRIORITIES.map(priorityLabel)];

/** The same for every repository; saved in the profile so diagnostics can show it. */
export const GITHUB_STAGE_MAPPING: StageMapping = {
  ...Object.fromEntries(OPEN_STAGES.map((stage) => [stage, stageLabel(stage)])),
  done: "closed as completed",
  cancelled: "closed as not planned",
};

export function closeReasonFor(stage: CanonicalStage): CloseReason | null {
  if (stage === "done") return "completed";
  return stage === "cancelled" ? "not_planned" : null;
}

const isStageLabel = (name: string): boolean => name.toLowerCase().startsWith(STAGE_PREFIX);
const isPriorityLabel = (name: string): boolean => name.toLowerCase().startsWith(PRIORITY_PREFIX);

export interface LabelSet {
  /** Labels the user owns, as callers see them. */
  readonly own: readonly string[];
  readonly stages: readonly string[];
  readonly priorities: readonly string[];
}

export function splitLabels(names: readonly string[]): LabelSet {
  return {
    own: names.filter((name) => !isStageLabel(name) && !isPriorityLabel(name)).sort(),
    stages: names.filter(isStageLabel).sort(),
    priorities: names.filter(isPriorityLabel).sort(),
  };
}

/** The one stage these labels name; none and several both mean no stage. */
export function stageOfLabels(stages: readonly string[]): OpenStage | null {
  return stages.length === 1 ? OPEN_STAGES.find((stage) => stageLabel(stage) === stages[0]!.toLowerCase()) ?? null : null;
}

export function priorityOfLabels(priorities: readonly string[]): number | null {
  return priorities.length === 1 ? PRIORITIES.find((level) => priorityLabel(level) === priorities[0]!.toLowerCase()) ?? null : null;
}

/** GitHub treats label names that differ only in case as one label. */
export function hasLabel(names: readonly string[], name: string): boolean {
  return names.some((entry) => entry.toLowerCase() === name.toLowerCase());
}

/** Keep the first of names that GitHub would store as one label. */
export function uniqueLabels(names: readonly string[]): readonly string[] {
  return names.filter((name, index) => !hasLabel(names.slice(0, index), name));
}

export function sameLabels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name) => hasLabel(b, name));
}

/** Refuse labels that Board manages or that GitHub cannot store, before anything is written. */
export function assertUserLabels(labels: readonly string[]): void {
  for (const label of labels) {
    if (isStageLabel(label) || isPriorityLabel(label)) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Label "${label}" is managed by Board. Move the card to change its stage, or set its priority.`,
      });
    }
    if ([...label].length > MAX_LABEL_LENGTH) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Label "${label.slice(0, 32)}..." is longer than the ${MAX_LABEL_LENGTH} characters GitHub allows.`,
      });
    }
  }
}
