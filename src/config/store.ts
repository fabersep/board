import { isDeepStrictEqual } from "node:util";
import { withFileLock } from "../audit/lock.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { BoardError } from "../domain/errors.js";
import { isRepositoryName } from "../domain/validation.js";
import {
  CANONICAL_STAGES,
  type AccessMode,
  type BoardConfig,
  type CanonicalStage,
  type ConnectionProfile,
  type ProviderKind,
  type SetupMode,
  type StageMapping,
} from "../domain/types.js";
import { writePrivateFileAtomic } from "./permissions.js";

/**
 * Private configuration store with strict runtime validation (NODE-03, ERR-05, SEC-04).
 */

export const DEFAULT_PROFILE_NAME = "local-sqlite";
export const DEFAULT_PROJECT_KEY = "PERSONAL";
export const DEFAULT_IDENTITY = "local-user";

export const DEFAULT_SQLITE_STAGE_MAPPING: Readonly<Record<CanonicalStage, string>> = {
  ideas: "Ideas",
  backlog: "Backlog",
  ready: "Ready",
  in_progress: "In Progress",
  in_review: "In Review",
  waiting_human: "Waiting for Human",
  waiting_release: "Waiting for Release",
  done: "Done",
  cancelled: "Cancelled",
};

const VALID_PROVIDERS = new Set<string>(["sqlite", "vikunja", "github"]);
const VALID_MODES = new Set<string>(["embedded", "connect", "install-native", "install-compose"]);
const VALID_ACCESS = new Set<string>(["read", "write"]);
const VALID_STAGES = new Set<string>(CANONICAL_STAGES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): string {
  const val = obj[field];
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Configuration field "${context}.${field}" must be a non-empty string.`,
    });
  }
  return val;
}

function readOptionalString(
  obj: Record<string, unknown>,
  field: string,
  context: string,
): string | undefined {
  const val = obj[field];
  if (val === undefined) {
    return undefined;
  }
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Configuration field "${context}.${field}" must be a non-empty string when provided.`,
    });
  }
  return val;
}

function validateStageMapping(raw: unknown, context: string): StageMapping {
  if (!isRecord(raw)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Configuration field "${context}.stageMapping" must be an object.`,
    });
  }

  const mapping: StageMapping = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!VALID_STAGES.has(key)) {
      throw new BoardError({
        code: "CONFIG_INVALID",
        message: `Unknown canonical stage "${key}" in "${context}.stageMapping".`,
      });
    }
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new BoardError({
        code: "CONFIG_INVALID",
        message: `Stage mapping "${context}.stageMapping.${key}" must be a non-empty string.`,
      });
    }
    mapping[key as CanonicalStage] = value;
  }

  return mapping;
}

function readOptionalPositiveInt(
  raw: Record<string, unknown>,
  key: string,
  ctx: string,
): number | undefined {
  const value = raw[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Configuration field "${ctx}.${key}" must be a positive integer.`,
    });
  }
  return value;
}

function validateProfile(name: string, raw: unknown): ConnectionProfile {
  const ctx = `profiles.${name}`;
  if (!isRecord(raw)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Configuration profile "${name}" must be an object.`,
    });
  }

  const provider = readNonEmptyString(raw, "provider", ctx);
  if (!VALID_PROVIDERS.has(provider)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Unsupported provider "${provider}" in "${ctx}".`,
    });
  }

  const mode = readNonEmptyString(raw, "mode", ctx);
  if (!VALID_MODES.has(mode)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Unsupported setup mode "${mode}" in "${ctx}".`,
    });
  }

  const access = readNonEmptyString(raw, "access", ctx);
  if (!VALID_ACCESS.has(access)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Unsupported access level "${access}" in "${ctx}".`,
    });
  }

  // Reject inline secrets accidentally placed in config.json (SEC-01, AC-102).
  for (const forbidden of ["token", "password", "apiKey", "secret"]) {
    if (raw[forbidden] !== undefined) {
      throw new BoardError({
        code: "CONFIG_INVALID",
        message: `Configuration profile "${name}" must not store inline credentials ("${forbidden}").`,
      });
    }
  }

  const databasePath = readOptionalString(raw, "databasePath", ctx);
  const baseUrl = readOptionalString(raw, "baseUrl", ctx);
  const insecureHttpConsent = readOptionalString(raw, "insecureHttpConsent", ctx);
  const credentialRef = readOptionalString(raw, "credentialRef", ctx);
  const repository = readOptionalString(raw, "repository", ctx);

  const remoteProjectId = readOptionalPositiveInt(raw, "remoteProjectId", ctx);
  const remoteViewId = readOptionalPositiveInt(raw, "remoteViewId", ctx);

  if (
    provider === "vikunja" &&
    (baseUrl === undefined ||
      credentialRef === undefined ||
      remoteProjectId === undefined ||
      remoteViewId === undefined)
  ) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Vikunja profile "${name}" requires "baseUrl", "credentialRef", "remoteProjectId" and "remoteViewId".`,
    });
  }

  if (
    provider === "github" &&
    (repository === undefined || !isRepositoryName(repository) || credentialRef === undefined || remoteProjectId === undefined)
  ) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `GitHub profile "${name}" requires "repository" (owner/name), "credentialRef" and "remoteProjectId".`,
    });
  }

  if (provider === "sqlite" && databasePath === undefined) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `SQLite profile "${name}" requires "databasePath".`,
    });
  }

  const profile: ConnectionProfile = {
    name: readNonEmptyString(raw, "name", ctx),
    provider: provider as ProviderKind,
    mode: mode as SetupMode,
    access: access as AccessMode,
    identity: readNonEmptyString(raw, "identity", ctx),
    projectKey: readNonEmptyString(raw, "projectKey", ctx),
    stageMapping: validateStageMapping(raw["stageMapping"], ctx),
    createdAt: readNonEmptyString(raw, "createdAt", ctx),
    updatedAt: readNonEmptyString(raw, "updatedAt", ctx),
    ...(databasePath !== undefined ? { databasePath: path.resolve(databasePath) } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(insecureHttpConsent !== undefined ? { insecureHttpConsent } : {}),
    ...(credentialRef !== undefined ? { credentialRef } : {}),
    ...(repository !== undefined ? { repository } : {}),
    ...(remoteProjectId !== undefined ? { remoteProjectId } : {}),
    ...(remoteViewId !== undefined ? { remoteViewId } : {}),
  };

  return profile;
}

export function parseBoardConfig(rawJson: string): BoardConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err: unknown) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: "Configuration file is not valid JSON.",
      cause: err,
    });
  }

  if (!isRecord(parsed)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: "Configuration root must be a JSON object.",
    });
  }

  if (parsed["schemaVersion"] !== 1) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: "Unsupported or missing configuration schemaVersion (expected 1).",
    });
  }

  const activeProfile = readNonEmptyString(parsed, "activeProfile", "config");
  const rawProfiles = parsed["profiles"];
  if (!isRecord(rawProfiles)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: 'Configuration field "profiles" must be an object.',
    });
  }

  const profiles: Record<string, ConnectionProfile> = Object.create(null) as Record<string, ConnectionProfile>;
  for (const [profileName, rawProfile] of Object.entries(rawProfiles)) {
    profiles[profileName] = validateProfile(profileName, rawProfile);
  }

  if (profiles[activeProfile] === undefined) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Active profile "${activeProfile}" is not defined in "profiles".`,
    });
  }

  return {
    schemaVersion: 1,
    activeProfile,
    profiles,
  };
}

export async function loadBoardConfig(configFile: string): Promise<BoardConfig | null> {
  let raw: string;
  try {
    raw = await fs.readFile(configFile, "utf8");
  } catch (err: unknown) {
    const isMissing =
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: unknown }).code === "ENOENT";
    if (isMissing) {
      return null;
    }
    throw new BoardError({
      code: "STORAGE_ERROR",
      message: `Unable to read configuration file: ${configFile}`,
      cause: err,
    });
  }

  return parseBoardConfig(raw);
}

export async function saveBoardConfig(configFile: string, config: BoardConfig): Promise<void> {
  // Validate before persisting to prevent writing corrupt config.
  const serialized = `${JSON.stringify(config, null, 2)}\n`;
  parseBoardConfig(serialized);
  await writePrivateFileAtomic(configFile, serialized);
}

export interface CreateSqliteProfileOptions {
  readonly profileName?: string;
  readonly databasePath: string;
  readonly projectKey?: string;
  readonly identity?: string;
  readonly access?: AccessMode;
  readonly now?: string;
}

export function createSqliteProfile(options: CreateSqliteProfileOptions): ConnectionProfile {
  const now = options.now ?? new Date().toISOString();
  return {
    name: options.profileName ?? DEFAULT_PROFILE_NAME,
    provider: "sqlite",
    mode: "embedded",
    access: options.access ?? "read",
    identity: options.identity ?? DEFAULT_IDENTITY,
    projectKey: options.projectKey ?? DEFAULT_PROJECT_KEY,
    stageMapping: { ...DEFAULT_SQLITE_STAGE_MAPPING },
    databasePath: path.resolve(options.databasePath),
    createdAt: now,
    updatedAt: now,
  };
}

/** Preserve other profiles and detect a competing update to the same profile. */
export async function activateProfile(
  configFile: string,
  profile: ConnectionProfile,
  previous: ConnectionProfile | undefined,
  expectedActive?: string,
): Promise<void> {
  await withFileLock(configFile, async () => {
    const current = await loadBoardConfig(configFile);
    if (!isDeepStrictEqual(current?.profiles[profile.name], previous)) {
      throw new BoardError({ code: "CONFLICT", message: "The setup profile changed while Board was configuring it. Review the current configuration before retrying." });
    }
    if (expectedActive !== undefined && current?.activeProfile !== expectedActive) {
      throw new BoardError({ code: "CONFLICT", message: "The confirmed setup plan changed: another board became active. Run faber-board init to review it again." });
    }
    await saveBoardConfig(configFile, {
      schemaVersion: 1,
      activeProfile: profile.name,
      profiles: { ...current?.profiles, [profile.name]: profile },
    });
  });
}
