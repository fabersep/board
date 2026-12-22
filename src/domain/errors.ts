/**
 * Consistent typed error contract for @fabersep/board (ERR-04, ERR-06, API-03).
 */

export type BoardErrorCode =
  | "INVALID_ARGUMENT"
  | "CONFIG_INVALID"
  | "CONFIG_MISSING"
  | "PERMISSION_ERROR"
  | "ACCESS_DENIED"
  | "PROVIDER_READ_ONLY"
  | "PROVIDER_ERROR"
  | "UNSUPPORTED_OPERATION"
  | "AUDIT_UNAVAILABLE"
  | "AUDIT_LOCK_TIMEOUT"
  | "STORAGE_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  /** A write may or may not have been applied; read the card before retrying (FR-08). */
  | "WRITE_UNCERTAIN";

export interface BoardErrorOptions {
  readonly code: BoardErrorCode;
  readonly message: string;
  readonly cause?: unknown;
  readonly details?: Record<string, unknown>;
}

export class BoardError extends Error {
  public readonly code: BoardErrorCode;
  public readonly details?: Record<string, unknown>;

  public constructor(options: BoardErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "BoardError";
    this.code = options.code;
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

/** The refusal for work on an in-progress card nobody owns: it names how to take the card over. */
export function unownedInProgressMessage(cardKey: string, profileName?: string): string {
  // The command must reach the same profile, or it would assign the card to another identity.
  const profile = profileName === undefined
    ? ""
    : ` --profile ${/^[A-Za-z0-9._-]+$/.test(profileName) ? profileName : `'${profileName}'`}`;
  return `Card "${cardKey}" is in progress without an owner. Move it to in_progress again to take ownership: ` +
    `"faber-board move ${cardKey} in_progress${profile}" (CLI) or board_move with key "${cardKey}" and stage "in_progress" (MCP). ` +
    `The move is refused while a prerequisite is unfinished, so finish those first. ` +
    `The move changes the card version: read the card again before retrying.`;
}

export function isBoardError(value: unknown): value is BoardError {
  return value instanceof BoardError;
}

export function getErrorMessage(value: unknown): string {
  if (value instanceof Error) {
    return value.message;
  }
  if (typeof value === "string") {
    return value;
  }
  return "Unknown error";
}
