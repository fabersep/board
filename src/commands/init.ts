import { assertUnmanagedProfileName } from "../provisioning/state.js";
import * as path from "node:path";
import { ensurePrivateDir, ensurePrivateFile } from "../config/permissions.js";
import { resolveBoardPaths, type PathResolverOptions } from "../config/paths.js";
import {
  createSqliteProfile,
  DEFAULT_IDENTITY,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROJECT_KEY,
  loadBoardConfig,
  activateProfile,
} from "../config/store.js";
import { BoardError } from "../domain/errors.js";
import { validateSqliteProjectKey } from "../domain/validation.js";
import type {
  AccessMode,
  ConnectionProfile,
  ProjectSummary,
  ProviderCatalogEntry,
  ProviderKind,
} from "../domain/types.js";
import {
  BACKUP_GUIDE_URL,
  getProviderCatalogEntry,
  getQualifiedProviders,
} from "../providers/registry.js";
import { LocalSqliteProvider } from "../providers/sqlite/provider.js";
import { formatRegistrations, registerMcpClients, type ClientRegistration, type McpClientKind } from "../mcp/clients.js";

/**
 * `faber-board init` and `faber-board init --preview` (FR-03, AC-12, AC-89, AC-110, AC-113).
 */

export interface InitCommandOptions {
  readonly preview?: boolean;
  readonly verifyProfile?: (profile: ConnectionProfile | undefined) => void;
  readonly provider?: ProviderKind;
  readonly profileName?: string;
  readonly projectKey?: string;
  readonly identity?: string;
  readonly access?: AccessMode;
  /** Register the stdio MCP entry only in these clients (AC-11). */
  readonly mcpClients?: readonly McpClientKind[];
  readonly pathOptions?: PathResolverOptions;
}

export interface InitPreviewPlan {
  readonly preview: true;
  readonly provider: ProviderKind;
  readonly profileName: string;
  readonly projectKey: string;
  readonly access: AccessMode;
  readonly identity: string;
  readonly configFile: string;
  readonly databasePath: string;
  readonly auditLogFile: string;
  readonly qualifiedProviders: readonly ProviderCatalogEntry[];
  readonly clientRegistrations: readonly ClientRegistration[];
  readonly backupGuide: string;
  readonly existingConfigDetected: boolean;
}

export interface InitExecutionResult {
  readonly preview: false;
  readonly provider: ProviderKind;
  readonly profileName: string;
  readonly project: ProjectSummary;
  readonly projectCreated: boolean;
  readonly access: AccessMode;
  readonly identity: string;
  readonly configFile: string;
  readonly databasePath: string;
  readonly auditLogFile: string;
  readonly backupGuide: string;
  readonly ownershipBoundary: string;
  readonly clientRegistrations: readonly ClientRegistration[];
}

export type InitCommandResult = InitPreviewPlan | InitExecutionResult;

const OWNERSHIP_BOUNDARY_SQLITE =
  "Ownership follows the configured local SQLite profile identity. Sessions sharing this identity share its active assignment.";

function validateSelectedProvider(provider: ProviderKind): ProviderCatalogEntry {
  const entry = getProviderCatalogEntry(provider);
  if (entry === undefined) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Unknown provider "${provider}".`,
    });
  }

  const hasQualifiedMode = entry.modes.some((mode) => mode.qualified);
  if (!hasQualifiedMode) {
    const qualifiedNames = getQualifiedProviders()
      .map((p) => p.kind)
      .join(", ");
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: `Provider "${provider}" has no qualified setup mode in this release. Qualified providers: ${qualifiedNames}.`,
    });
  }

  return entry;
}

export async function runInitCommand(options: InitCommandOptions = {}): Promise<InitCommandResult> {
  const provider: ProviderKind = options.provider ?? "sqlite";
  validateSelectedProvider(provider);
  if (provider !== "sqlite") {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Local setup creates only a SQLite board. Connect Vikunja with --url and --project, or GitHub Issues with --repo.",
    });
  }

  const paths = resolveBoardPaths(options.pathOptions);
  const existingConfig = await loadBoardConfig(paths.configFile);

  const profileName = options.profileName ?? existingConfig?.activeProfile ?? DEFAULT_PROFILE_NAME;
  await assertUnmanagedProfileName(paths.stateDir, profileName);
  const existingProfile = existingConfig?.profiles[profileName];
  options.verifyProfile?.(existingProfile);
  if (existingProfile !== undefined && (existingProfile.provider !== "sqlite" || existingProfile.mode !== "embedded")) {
    throw new BoardError({
      code: "CONFLICT",
      message: `Profile "${profileName}" belongs to another setup. Choose a different --profile for SQLite.`,
    });
  }

  const projectKey =
    options.projectKey !== undefined
      ? validateSqliteProjectKey(options.projectKey)
      : (existingProfile?.projectKey ?? DEFAULT_PROJECT_KEY);
  const identity =
    options.identity ?? existingProfile?.identity ?? DEFAULT_IDENTITY;
  const access: AccessMode =
    options.access ?? existingProfile?.access ?? "read";
  const databasePath = path.resolve(
    existingProfile?.databasePath ?? paths.defaultDatabaseFile,
  );

  const env = options.pathOptions?.env ?? process.env;
  const registrationOptions = (preview: boolean) => ({
    clients: options.mcpClients ?? [],
    profileName,
    access,
    preview,
    env,
    ...(options.pathOptions?.homedir !== undefined ? { homedir: options.pathOptions.homedir } : {}),
  });

  // Preview mode: zero filesystem side effects (AC-12).
  if (options.preview === true) {
    return {
      preview: true,
      provider,
      profileName,
      projectKey,
      access,
      identity,
      configFile: paths.configFile,
      databasePath,
      auditLogFile: paths.auditLogFile,
      qualifiedProviders: getQualifiedProviders(),
      clientRegistrations: await registerMcpClients(registrationOptions(true)),
      backupGuide: BACKUP_GUIDE_URL,
      existingConfigDetected: existingConfig !== null,
    };
  }

  const now = new Date().toISOString();
  const profile: ConnectionProfile =
    existingProfile !== undefined
      ? {
          ...existingProfile,
          access,
          identity,
          projectKey,
          databasePath,
          updatedAt: now,
        }
      : createSqliteProfile({
          profileName,
          databasePath,
          projectKey,
          identity,
          access,
          now,
        });

  await ensurePrivateDir(paths.configDir);
  await ensurePrivateDir(paths.dataDir);
  await ensurePrivateDir(paths.stateDir);
  await ensurePrivateDir(paths.credentialsDir);
  await ensurePrivateFile(paths.auditLogFile);

  const sqliteProvider = new LocalSqliteProvider({ databasePath });
  let starter;
  try {
    starter = await sqliteProvider.ensureStarterProject(projectKey);
  } finally {
    await sqliteProvider.close();
  }

  await activateProfile(paths.configFile, profile, existingProfile);
  // Only after the board is verified and active, and only in the selected clients.
  const clientRegistrations = await registerMcpClients(registrationOptions(false));

  return {
    preview: false,
    provider,
    profileName,
    project: starter.project,
    projectCreated: starter.created,
    access,
    identity,
    configFile: paths.configFile,
    databasePath,
    auditLogFile: paths.auditLogFile,
    backupGuide: BACKUP_GUIDE_URL,
    ownershipBoundary: OWNERSHIP_BOUNDARY_SQLITE,
    clientRegistrations,
  };
}

export function formatInitHuman(result: InitCommandResult): string {
  if (result.preview) {
    const lines: string[] = [
      "FaberSEP Board — Setup Preview (no files will be created or modified)",
      "",
      `Provider:      ${result.provider} (embedded Local SQLite)`,
      `Profile:       ${result.profileName}`,
      `Project:       ${result.projectKey}`,
      `Access:        ${result.access} (default read-only unless explicitly set to write)`,
      `Identity:      ${result.identity}`,
      `Config file:   ${result.configFile}`,
      `Database path: ${result.databasePath}`,
      `Audit log:     ${result.auditLogFile}`,
      ...formatRegistrations(result.clientRegistrations).map((line, i) => `${i === 0 ? "MCP clients:   " : "               "}${line}`),
      `Backup guide:  ${result.backupGuide}`,
      "",
      "Qualified providers:",
    ];

    for (const entry of result.qualifiedProviders) {
      const modes = entry.modes
        .filter((m) => m.qualified)
        .map((m) => m.mode)
        .join(", ");
      lines.push(`  - ${entry.displayName} (${entry.kind}) [modes: ${modes}]`);
      lines.push(`    License: ${entry.licenseName} (${entry.licenseUrl})`);
      lines.push(`    Prerequisites: ${entry.prerequisites.join("; ")}`);
    }

    return lines.join("\n");
  }

  const projectState = result.projectCreated
    ? `created starter project (${result.project.cardCount} cards)`
    : `reopened existing project (${result.project.cardCount} cards preserved)`;

  return [
    "FaberSEP Board — Local Setup Complete",
    "",
    `Provider:      ${result.provider} (Local SQLite)`,
    `Profile:       ${result.profileName}`,
    `Project:       ${result.project.key} — ${projectState}`,
    `Access:        ${result.access}`,
    `Identity:      ${result.identity}`,
    `Config file:   ${result.configFile}`,
    `Database path: ${result.databasePath}`,
    `Audit log:     ${result.auditLogFile}`,
    ...formatRegistrations(result.clientRegistrations).map((line, i) => `${i === 0 ? "MCP clients:   " : "               "}${line}`),
    `Backup guide:  ${result.backupGuide}`,
    "",
    `Ownership:     ${result.ownershipBoundary}`,
  ].join("\n");
}
