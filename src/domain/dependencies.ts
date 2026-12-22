/** Wording shared by the providers when an open dependency blocks a move to `done` (Feature 06, FR-05). */

export type DependencyGate = "in_progress" | "done";

/** How the refusal starts and, for `done`, the two ways forward. */
export function blockedMoveText(cardKey: string, gate: DependencyGate, open: readonly string[]): { readonly start: string; readonly hint: string } {
  if (gate === "in_progress") return { start: `Cannot start ${cardKey}`, hint: "" };
  return {
    start: `Cannot move ${cardKey} to done`,
    hint: ` Finish ${open.join(", ")} first, or remove a dependency that no longer applies ("faber-board needs ${cardKey} <blocker> --remove", or board_needs with remove).`,
  };
}

export function openBlockerOnDoneText(cardKey: string, blockerKey: string): string {
  return `Cannot make ${cardKey} depend on ${blockerKey}: ${cardKey} is done and ${blockerKey} is not. Finish ${blockerKey} first, or leave out a dependency that does not apply.`;
}
