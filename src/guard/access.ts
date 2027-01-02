import type { AuditLogger } from "../audit/logger.js";
import { BoardError, isBoardError } from "../domain/errors.js";
import type {
  AccessMode,
  AccessProfile,
  BoardConfig,
  BoardWarning,
  GuardedWriteResult,
} from "../domain/types.js";
import type { BoardProvider } from "../providers/contract.js";

/**
 * Shared read/write access guard and audited mutation executor (FR-05, FR-07).
 * Covers AC-22, AC-39, AC-40, AC-42, AC-43, AC-109, AC-133.
 */

export interface StartupAccessOptions {
  readonly profileName?: string;
  readonly access?: AccessMode;
  readonly caller?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export interface WriteOperationMetadata {
  readonly operation: string;
  readonly projectKey?: string;
  readonly cardKey?: string;
  readonly signature?: string;
}

function parseAccessEnv(value: string | undefined): AccessMode | undefined {
  if (value == null || value.trim().length === 0) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "read" || normalized === "write") {
    return normalized;
  }
  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Invalid access mode "${value}". Expected "read" or "write".`,
  });
}

/**
 * Resolve the effective startup AccessProfile.
 * Defaults to read-only ("read") unless an explicit write profile is active (AC-22).
 */
export function resolveAccessProfile(
  config: BoardConfig,
  options: StartupAccessOptions = {},
): AccessProfile {
  const env = options.env ?? process.env;
  const profileName =
    options.profileName ??
    (env["FABER_BOARD_PROFILE"]?.trim() || undefined) ??
    config.activeProfile;

  const profile = config.profiles[profileName];
  if (profile === undefined) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Unknown board profile "${profileName}".`,
    });
  }

  const explicitAccess = options.access ?? parseAccessEnv(env["FABER_BOARD_ACCESS"]);
  // Saved profile access is a ceiling: a read profile can never write,
  // while a write profile can still be narrowed to read-only.
  const access: AccessMode =
    profile.access === "write" && explicitAccess !== "read" ? "write" : "read";

  const caller =
    options.caller ??
    (env["FABER_BOARD_CALLER"]?.trim() || undefined) ??
    profile.identity;

  return {
    profileName: profile.name,
    provider: profile.provider,
    access,
    caller,
    identity: profile.identity,
  };
}

export class AccessGuard {
  private readonly profile: AccessProfile;
  private readonly provider: Pick<BoardProvider, "kind" | "getEffectiveAccess">;
  private readonly audit: AuditLogger;

  public constructor(
    profile: AccessProfile,
    provider: Pick<BoardProvider, "kind" | "getEffectiveAccess">,
    audit: AuditLogger,
  ) {
    this.profile = profile;
    this.provider = provider;
    this.audit = audit;
  }

  public getProfile(): AccessProfile {
    return this.profile;
  }

  /**
   * Execute a state-mutating board operation behind access checks and intent/outcome auditing.
   *
   * Guarantees:
   * - Read-only profiles are denied without mutating the provider (AC-22).
   * - Read-only provider credentials/backends are denied even under a write profile (AC-109).
   * - Unwritable audit intent blocks the provider mutation completely (AC-42).
   * - Provider errors record a linked error outcome (AC-40).
   * - Unwritable audit outcome after a successful mutation returns the result with a warning
   *   and never replays the mutation (AC-43).
   * - Only compact metadata reaches the audit log (AC-133).
   */
  public async executeWrite<T>(
    meta: WriteOperationMetadata,
    mutate: () => Promise<T>,
  ): Promise<GuardedWriteResult<T>> {
    const auditBase = {
      caller: this.profile.caller,
      profile: this.profile.profileName,
      provider: this.provider.kind,
      operation: meta.operation,
      ...(meta.projectKey !== undefined ? { projectKey: meta.projectKey } : {}),
      ...(meta.cardKey !== undefined ? { cardKey: meta.cardKey } : {}),
      ...(meta.signature !== undefined ? { signature: meta.signature } : {}),
    };

    if (this.profile.access !== "write") {
      await this.tryRecordDenied({ ...auditBase, errorCode: "ACCESS_DENIED" });
      throw new BoardError({
        code: "ACCESS_DENIED",
        message:
          "Write denied: this session is read-only. If the profile is read-only, change its access to write with `faber-board init`. If only this session or client entry is, use `--access write` (`faber-board mcp register --access write` for a client). Then restart the client.",
      });
    }

    const providerAccess = await this.provider.getEffectiveAccess();
    if (providerAccess !== "write") {
      await this.tryRecordDenied({ ...auditBase, errorCode: "PROVIDER_READ_ONLY" });
      throw new BoardError({
        code: "PROVIDER_READ_ONLY",
        message:
          "Write denied: the configured provider connection or credential only permits read-only access.",
      });
    }

    // Record intent BEFORE any provider mutation (AC-39, AC-42).
    const intent = await this.audit.recordIntent(auditBase);

    let value: T;
    try {
      value = await mutate();
    } catch (err: unknown) {
      const errorCode = isBoardError(err) ? err.code : "PROVIDER_ERROR";
      await this.tryRecordOutcome({
        ...auditBase,
        intentId: intent.intentId,
        status: "error",
        errorCode,
      });
      throw err;
    }

    // Record outcome AFTER successful mutation; never replay on outcome logging failure (AC-43).
    const warnings: BoardWarning[] = [];
    try {
      await this.audit.recordOutcome({
        ...auditBase,
        intentId: intent.intentId,
        status: "ok",
      });
    } catch {
      warnings.push({
        code: "AUDIT_OUTCOME_FAILED",
        message:
          "The provider accepted the write, but recording the audit outcome failed. Do not replay the write without inspecting board state.",
      });
    }

    return {
      value,
      intentId: intent.intentId,
      warnings,
    };
  }

  private async tryRecordDenied(
    input: Parameters<AuditLogger["recordDenied"]>[0],
  ): Promise<void> {
    try {
      await this.audit.recordDenied(input);
    } catch {
      // Denial enforcement must never be bypassed if the audit file is unavailable.
    }
  }

  private async tryRecordOutcome(
    input: Parameters<AuditLogger["recordOutcome"]>[0],
  ): Promise<void> {
    try {
      await this.audit.recordOutcome(input);
    } catch {
      // Preserve the primary provider error when outcome logging also fails.
    }
  }
}
