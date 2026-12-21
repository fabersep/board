import * as fs from "node:fs/promises";
import * as path from "node:path";
import { resolveContainedPath } from "../config/paths.js";
import { ensurePrivateDir, writePrivateFileAtomic } from "../config/permissions.js";
import { BoardError } from "../domain/errors.js";
import type { InstallMode, ManagedIdentity, StorageLocations } from "./types.js";

/**
 * Record of resources a setup created, so repeat runs reuse them, resume without
 * duplicates and never take over something Board did not create (FR-12 Recover).
 */

export interface ManagedRecord {
  readonly schemaVersion: 1;
  readonly profileName: string;
  readonly mode: InstallMode;
  readonly version: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly instanceDir: string;
  readonly storage: StorageLocations;
  readonly username: string;
  readonly loginFile: string;
  readonly credentialRef: string;
  readonly steps: {
    readonly prepared: boolean;
    readonly accountCreated: boolean;
    readonly bootstrapped: boolean;
    readonly activated: boolean;
  };
  readonly identity: ManagedIdentity | null;
  readonly projectId: number | null;
  readonly viewId: number | null;
  readonly created: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export async function assertUnmanagedProfileName(stateDir: string, profileName: string): Promise<void> {
  if (NAME_RE.test(profileName) && await loadManagedRecord(stateDir, profileName) !== null) {
    throw new BoardError({ code: "CONFLICT", message: `Profile "${profileName}" is reserved by a managed installation. Choose a different --profile.` });
  }
}

export function managedRecordFile(stateDir: string, profileName: string): string {
  if (!NAME_RE.test(profileName)) {
    throw new BoardError({ code: "INVALID_ARGUMENT", message: `Invalid profile name "${profileName}".` });
  }
  return resolveContainedPath(path.join(stateDir, "managed"), `${profileName}.json`);
}

function isRecordShape(value: unknown): value is ManagedRecord {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const steps = v["steps"] as Record<string, unknown> | undefined;
  return (
    v["schemaVersion"] === 1 &&
    typeof v["profileName"] === "string" &&
    (v["mode"] === "install-native" || v["mode"] === "install-compose") &&
    typeof v["port"] === "number" &&
    typeof v["baseUrl"] === "string" &&
    typeof v["instanceDir"] === "string" &&
    typeof (v["storage"] as Record<string, unknown> | undefined)?.["database"] === "string" &&
    typeof (v["storage"] as Record<string, unknown> | undefined)?.["attachments"] === "string" &&
    typeof v["username"] === "string" &&
    typeof v["loginFile"] === "string" &&
    typeof v["credentialRef"] === "string" &&
    typeof steps === "object" &&
    steps !== null &&
    typeof steps["prepared"] === "boolean" &&
    typeof steps["accountCreated"] === "boolean" &&
    (v["projectId"] === null || (Number.isSafeInteger(v["projectId"]) && Number(v["projectId"]) > 0)) &&
    (v["viewId"] === null || (Number.isSafeInteger(v["viewId"]) && Number(v["viewId"]) > 0)) &&
    typeof steps["bootstrapped"] === "boolean" &&
    typeof steps["activated"] === "boolean" &&
    Array.isArray(v["created"])
  );
}

export async function loadManagedRecord(stateDir: string, profileName: string): Promise<ManagedRecord | null> {
  const file = managedRecordFile(stateDir, profileName);
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err: unknown) {
    if ((err as { code?: unknown }).code === "ENOENT") return null;
    throw new BoardError({ code: "STORAGE_ERROR", message: `Cannot read managed setup record ${file}.`, cause: err });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    throw new BoardError({ code: "CONFIG_INVALID", message: `Managed setup record ${file} is not valid JSON.`, cause: err });
  }
  if (!isRecordShape(parsed)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Managed setup record ${file} is incomplete. Board will not guess which resources it owns.`,
    });
  }
  return parsed;
}

export async function saveManagedRecord(stateDir: string, record: ManagedRecord): Promise<void> {
  await ensurePrivateDir(path.join(stateDir, "managed"));
  await writePrivateFileAtomic(
    managedRecordFile(stateDir, record.profileName),
    `${JSON.stringify({ ...record, updatedAt: new Date().toISOString() }, null, 2)}\n`,
  );
}
