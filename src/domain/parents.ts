import { BoardError } from "./errors.js";

/** Different cards allowed above a chosen parent, not counting that parent (FR-09). */
export const MAX_CARDS_ABOVE_PARENT = 200;

export function ownParentError(cardKey: string): BoardError {
  return new BoardError({ code: "INVALID_ARGUMENT", message: `Card "${cardKey}" cannot be its own parent.` });
}

export function parentCycleError(cardKey: string, parentKey: string): BoardError {
  return new BoardError({
    code: "CONFLICT",
    message: `"${parentKey}" is already below "${cardKey}", so it cannot be its parent. The current parent was kept.`,
    details: { cardKey, parentKey },
  });
}

/** The check could not finish, so the change is refused instead of risking a cycle. */
export function uncheckedParentError(parentKey: string, reason: string, cause?: unknown): BoardError {
  return new BoardError({
    code: "CONFLICT",
    message: `Could not rule out a cycle above "${parentKey}": ${reason} The current parent was kept.`,
    details: { parentKey },
    ...(cause !== undefined ? { cause } : {}),
  });
}

export function tooManyCardsAboveError(parentKey: string): BoardError {
  return uncheckedParentError(parentKey, `more than ${MAX_CARDS_ABOVE_PARENT} cards are above it.`);
}
