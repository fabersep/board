import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { ensurePrivateDir, PRIVATE_FILE_MODE } from "../config/permissions.js";
import { BoardError } from "../domain/errors.js";
import { redactText } from "../domain/redact.js";
import type { ProviderKind } from "../domain/types.js";
import { withFileLock } from "./lock.js";

/**
 * Metadata-only JSONL audit logger (FR-07, AC-39..AC-43, AC-102, AC-133).
 *
 * Strictly allowlists compact metadata fields and never stores secrets,
 * card descriptions, titles, comment bodies, or checkpoint notes.
 */

export type AuditRecordKind = "intent" | "outcome" | "denied";
export type AuditRecordStatus = "pending" | "ok" | "error" | "denied";

export interface AuditRecord {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly intentId: string;
  readonly kind: AuditRecordKind;
  readonly status: AuditRecordStatus;
  readonly timestamp: string;
  readonly caller: string;
  readonly profile: string;
  readonly provider: ProviderKind;
  readonly operation: string;
  readonly projectKey?: string;
  readonly cardKey?: string;
  readonly signature?: string;
  readonly errorCode?: string;
}

export interface AuditIntentInput {
  readonly caller: string;
  readonly profile: string;
  readonly provider: ProviderKind;
  readonly operation: string;
  readonly projectKey?: string;
  readonly cardKey?: string;
  readonly signature?: string;
}

export interface AuditOutcomeInput extends AuditIntentInput {
  readonly intentId: string;
  readonly status: "ok" | "error";
  readonly errorCode?: string;
}

export interface AuditDeniedInput extends AuditIntentInput {
  readonly errorCode: string;
}

export interface AuditLogger {
  readonly logFile: string;
  recordIntent(input: AuditIntentInput): Promise<AuditRecord>;
  recordOutcome(input: AuditOutcomeInput): Promise<AuditRecord>;
  recordDenied(input: AuditDeniedInput): Promise<AuditRecord>;
  checkWritable(): Promise<{ readonly writable: boolean; readonly message: string }>;
}

const MAX_META_LEN = 128;

function sanitizeMetadataValue(value: string, knownSecrets: readonly string[]): string {
  const redacted = redactText(value, knownSecrets).replace(/[\r\n\t]+/g, " ").trim();
  return redacted.length > MAX_META_LEN ? redacted.slice(0, MAX_META_LEN) : redacted;
}

function buildRecord(
  kind: AuditRecordKind,
  status: AuditRecordStatus,
  intentId: string,
  input: AuditIntentInput,
  knownSecrets: readonly string[],
  errorCode?: string,
): AuditRecord {
  const id = kind === "intent" || kind === "denied" ? intentId : crypto.randomUUID();
  const base: AuditRecord = {
    schemaVersion: 1,
    id,
    intentId,
    kind,
    status,
    timestamp: new Date().toISOString(),
    caller: sanitizeMetadataValue(input.caller, knownSecrets),
    profile: sanitizeMetadataValue(input.profile, knownSecrets),
    provider: input.provider,
    operation: sanitizeMetadataValue(input.operation, knownSecrets),
    ...(input.projectKey !== undefined
      ? { projectKey: sanitizeMetadataValue(input.projectKey, knownSecrets) }
      : {}),
    ...(input.cardKey !== undefined
      ? { cardKey: sanitizeMetadataValue(input.cardKey, knownSecrets) }
      : {}),
    ...(input.signature !== undefined
      ? { signature: sanitizeMetadataValue(input.signature, knownSecrets) }
      : {}),
    ...(errorCode !== undefined
      ? { errorCode: sanitizeMetadataValue(errorCode, knownSecrets) }
      : {}),
  };
  return base;
}

export class JsonlAuditLogger implements AuditLogger {
  public readonly logFile: string;
  private readonly knownSecrets: readonly string[];

  public constructor(logFile: string, knownSecrets: readonly string[] = []) {
    this.logFile = path.resolve(logFile);
    this.knownSecrets = knownSecrets;
  }

  public async recordIntent(input: AuditIntentInput): Promise<AuditRecord> {
    const intentId = crypto.randomUUID();
    const record = buildRecord("intent", "pending", intentId, input, this.knownSecrets);
    await this.appendRecord(record);
    return record;
  }

  public async recordOutcome(input: AuditOutcomeInput): Promise<AuditRecord> {
    const record = buildRecord(
      "outcome",
      input.status,
      input.intentId,
      input,
      this.knownSecrets,
      input.errorCode,
    );
    await this.appendRecord(record);
    return record;
  }

  public async recordDenied(input: AuditDeniedInput): Promise<AuditRecord> {
    const deniedId = crypto.randomUUID();
    const record = buildRecord(
      "denied",
      "denied",
      deniedId,
      input,
      this.knownSecrets,
      input.errorCode,
    );
    await this.appendRecord(record);
    return record;
  }

  public async checkWritable(): Promise<{ readonly writable: boolean; readonly message: string }> {
    const dir = path.dirname(this.logFile);
    try {
      await fs.access(dir, fs.constants.W_OK);
    } catch {
      return {
        writable: false,
        message: `Audit directory is not writable: ${dir}`,
      };
    }

    try {
      await fs.access(this.logFile, fs.constants.F_OK);
    } catch {
      // File does not exist yet, but parent directory is writable.
      return {
        writable: true,
        message: `Audit log directory is writable (${this.logFile}).`,
      };
    }

    try {
      await fs.access(this.logFile, fs.constants.W_OK);
      return {
        writable: true,
        message: `Audit log is writable (${this.logFile}).`,
      };
    } catch {
      return {
        writable: false,
        message: `Audit log file is not writable: ${this.logFile}`,
      };
    }
  }

  private async appendRecord(record: AuditRecord): Promise<void> {
    const dir = path.dirname(this.logFile);
    try {
      await ensurePrivateDir(dir);
    } catch (err: unknown) {
      throw new BoardError({
        code: "AUDIT_UNAVAILABLE",
        message: "Audit log directory is unavailable or unwritable.",
        cause: err,
      });
    }

    const line = `${JSON.stringify(record)}\n`;

    await withFileLock(this.logFile, async () => {
      let handle: fs.FileHandle;
      try {
        handle = await fs.open(this.logFile, "a", PRIVATE_FILE_MODE);
      } catch (err: unknown) {
        throw new BoardError({
          code: "AUDIT_UNAVAILABLE",
          message: "Unable to open audit log for appending.",
          cause: err,
        });
      }

      try {
        await handle.writeFile(line, "utf8");
        await handle.sync();
      } catch (err: unknown) {
        throw new BoardError({
          code: "AUDIT_UNAVAILABLE",
          message: "Unable to write entry to audit log.",
          cause: err,
        });
      } finally {
        await handle.close();
      }
    });
  }
}

export async function readAuditRecords(logFile: string): Promise<AuditRecord[]> {
  let raw: string;
  try {
    raw = await fs.readFile(logFile, "utf8");
  } catch (err: unknown) {
    const isMissing =
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: unknown }).code === "ENOENT";
    if (isMissing) {
      return [];
    }
    throw new BoardError({
      code: "STORAGE_ERROR",
      message: `Unable to read audit log: ${logFile}`,
      cause: err,
    });
  }

  const lines = raw.split("\n").filter((line) => line.trim().length > 0);
  const records: AuditRecord[] = [];
  for (const line of lines) {
    records.push(JSON.parse(line) as AuditRecord);
  }
  return records;
}
