import { JsonlAuditLogger } from "../audit/logger.js";
import { resolveBoardPaths, type PathResolverOptions } from "../config/paths.js";
import { checkPrivatePermissions } from "../config/permissions.js";
import { loadBoardConfig } from "../config/store.js";
import { getErrorMessage } from "../domain/errors.js";
import { collectEnvSecrets, redactText } from "../domain/redact.js";
import {
  CANONICAL_STAGES,
  type ConnectionProfile,
  type DiagnosticCheck,
  type DoctorReport,
  type ProviderCapabilities,
} from "../domain/types.js";
import type { BoardProvider } from "../providers/contract.js";
import { BACKUP_GUIDE_DOC_PATH } from "../providers/registry.js";
import { LocalSqliteProvider } from "../providers/sqlite/provider.js";
import { loadManagedRecord } from "../provisioning/state.js";
import { createDefaultProvider as createTaskProvider } from "./tasks.js";

/**
 * `faber-board doctor` — non-mutating diagnostics (FR-03, AC-13, AC-102, AC-117).
 */

export type DoctorProvider = Pick<
  BoardProvider,
  "kind" | "displayName" | "getCapabilities" | "getEffectiveAccess" | "checkHealth" | "close"
>;

export interface DoctorCommandOptions {
  readonly profileName?: string;
  readonly pathOptions?: PathResolverOptions;
  readonly knownSecrets?: readonly string[];
  readonly providerFactory?: (profile: ConnectionProfile) => DoctorProvider;
}

const REQUIRED_CORE_STAGES = ["backlog", "in_progress", "done"] as const;

function sanitizeCheck(check: DiagnosticCheck, secrets: readonly string[]): DiagnosticCheck {
  return {
    ...check,
    message: redactText(check.message, secrets),
  };
}

function evaluateStageMappings(profile: ConnectionProfile): DiagnosticCheck {
  const mappedStages = Object.keys(profile.stageMapping);
  const missingCore = REQUIRED_CORE_STAGES.filter((s) => profile.stageMapping[s] === undefined);
  const missingAll = CANONICAL_STAGES.filter((s) => profile.stageMapping[s] === undefined);

  if (mappedStages.length === 0 || missingCore.length > 0) {
    return {
      id: "stage_mappings",
      label: "Stage mappings",
      status: "fail",
      message: `Missing required canonical stage mappings: ${missingCore.join(", ")}.`,
      details: {
        mappedCount: mappedStages.length,
        missingStages: missingAll,
      },
    };
  }

  if (missingAll.length > 0) {
    return {
      id: "stage_mappings",
      label: "Stage mappings",
      status: "warn",
      message: `Mapped ${mappedStages.length}/${CANONICAL_STAGES.length} canonical stages. Unmapped optional stages: ${missingAll.join(", ")}.`,
      details: {
        mappedCount: mappedStages.length,
        missingStages: missingAll,
      },
    };
  }

  return {
    id: "stage_mappings",
    label: "Stage mappings",
    status: "pass",
    message: `All ${CANONICAL_STAGES.length} canonical stages are mapped.`,
    details: {
      mappedCount: mappedStages.length,
    },
  };
}

function createDefaultProvider(profile: ConnectionProfile, pathOptions?: PathResolverOptions): BoardProvider {
  if (profile.provider === "sqlite" && profile.databasePath !== undefined) {
    return new LocalSqliteProvider({
      databasePath: profile.databasePath,
      readOnly: true,
    });
  }
  // Diagnostics only read; the Vikunja provider issues GET requests in checkHealth.
  return createTaskProvider(profile, true, resolveBoardPaths(pathOptions));
}

export async function runDoctorCommand(options: DoctorCommandOptions = {}): Promise<DoctorReport> {
  const paths = resolveBoardPaths(options.pathOptions);
  const envSecrets = collectEnvSecrets(options.pathOptions?.env);
  const secrets = [...envSecrets, ...(options.knownSecrets ?? [])];

  const checks: DiagnosticCheck[] = [];

  // 1. Configuration syntax & schema
  let config;
  try {
    config = await loadBoardConfig(paths.configFile);
  } catch (err: unknown) {
    checks.push(
      sanitizeCheck(
        {
          id: "config",
          label: "Configuration",
          status: "fail",
          message: `Configuration is invalid: ${getErrorMessage(err)}`,
        },
        secrets,
      ),
    );
    return {
      ok: false,
      activeProfile: null,
      provider: null,
      access: null,
      backupGuide: BACKUP_GUIDE_DOC_PATH,
      checks,
    };
  }

  if (config === null) {
    checks.push({
      id: "config",
      label: "Configuration",
      status: "fail",
      message: `No configuration found at ${paths.configFile}. Run \`faber-board init\` first.`,
    });
    return {
      ok: false,
      activeProfile: null,
      provider: null,
      access: null,
      backupGuide: BACKUP_GUIDE_DOC_PATH,
      checks,
    };
  }

  const targetProfileName = options.profileName ?? config.activeProfile;
  const profile = config.profiles[targetProfileName];
  if (profile === undefined) {
    checks.push({
      id: "config",
      label: "Configuration",
      status: "fail",
      message: `Requested profile "${targetProfileName}" was not found in configuration.`,
    });
    return {
      ok: false,
      activeProfile: null,
      provider: null,
      access: null,
      backupGuide: BACKUP_GUIDE_DOC_PATH,
      checks,
    };
  }

  checks.push({
    id: "config",
    label: "Configuration",
    status: "pass",
    message: `Loaded valid configuration (${paths.configFile}); active profile "${profile.name}".`,
  });

  // 2. Connectivity & 3. Credentials & Capabilities
  let capabilities: ProviderCapabilities | undefined;
  let databasePath: string | undefined = profile.databasePath;

  const factory =
    options.providerFactory ?? ((p: ConnectionProfile) => createDefaultProvider(p, options.pathOptions));
  let provider: DoctorProvider | null = null;
  try {
    provider = factory(profile);
    capabilities = provider.getCapabilities();
    const health = await provider.checkHealth(profile.stageMapping);
    if (health.databasePath !== undefined) {
      databasePath = health.databasePath;
    }

    checks.push(
      sanitizeCheck(
        {
          id: "connectivity",
          label: "Backend reachability",
          status: health.reachable ? "pass" : "fail",
          message: health.message,
        },
        secrets,
      ),
    );
    if (health.storageNote !== undefined) {
      checks.push({
        id: "backup",
        label: "Backup procedure",
        status: "pass",
        message: health.storageNote,
      });
    }

    checks.push(
      sanitizeCheck(
        {
          id: "credentials",
          label: "Credential access",
          status: health.credentialValid ? "pass" : "fail",
          message: health.credentialValid
            ? `Credentials verified (effective provider access: ${health.effectiveAccess}).`
            : `Credential validation failed for profile "${profile.name}".`,
        },
        secrets,
      ),
    );
  } catch (err: unknown) {
    checks.push(
      sanitizeCheck(
        {
          id: "connectivity",
          label: "Backend reachability",
          status: "fail",
          message: `Backend check failed: ${getErrorMessage(err)}`,
        },
        secrets,
      ),
    );
    checks.push(
      sanitizeCheck(
        {
          id: "credentials",
          label: "Credential access",
          status: "fail",
          message: `Credential check could not complete: ${getErrorMessage(err)}`,
        },
        secrets,
      ),
    );
  } finally {
    if (provider !== null) {
      await provider.close();
    }
  }

  // Managed installs: report where the data lives and how to resume (AC-131).
  if (profile.mode === "install-native" || profile.mode === "install-compose") {
    try {
      const record = await loadManagedRecord(paths.stateDir, profile.name);
      checks.push(
        record === null
          ? {
              id: "managed_storage",
              label: "Managed storage",
              status: "warn",
              message: "No managed setup record found; repeat `faber-board init` for this profile to resume.",
            }
          : {
              id: "managed_storage",
              label: "Managed storage",
              status: "pass",
              message: `Managed ${record.mode} instance at ${record.baseUrl}. Database: ${record.storage.database}. Attachments: ${record.storage.attachments}. After a reboot or crash, repeat \`faber-board init\` for profile "${record.profileName}" to resume.`,
              details: { ...record.storage, instanceDir: record.instanceDir },
            },
      );
    } catch (err: unknown) {
      checks.push({ id: "managed_storage", label: "Managed storage", status: "fail", message: getErrorMessage(err) });
    }
  }

  // 4. Stage mappings
  checks.push(evaluateStageMappings(profile));

  // 5. Private storage permissions
  const pathsToCheck = [
    paths.configDir,
    paths.configFile,
    ...(databasePath !== undefined ? [databasePath] : []),
    paths.auditLogFile,
  ];
  const permResults = await Promise.all(pathsToCheck.map((p) => checkPrivatePermissions(p)));
  const insecure = permResults.filter((r) => r.exists && !r.secure);
  const missingPermPaths = permResults.filter((r) => !r.exists);

  if (insecure.length > 0) {
    checks.push({
      id: "permissions",
      label: "Private storage permissions",
      status: "fail",
      message: insecure.map((r) => `${r.path}: ${r.message}`).join(" | "),
    });
  } else if (missingPermPaths.length > 0) {
    checks.push({
      id: "permissions",
      label: "Private storage permissions",
      status: "warn",
      message: `Existing storage is user-only, but some paths do not exist yet: ${missingPermPaths.map((r) => r.path).join(", ")}.`,
    });
  } else {
    checks.push({
      id: "permissions",
      label: "Private storage permissions",
      status: "pass",
      message: "All configuration, database, and audit paths enforce user-only permissions.",
    });
  }

  // 6. Audit log writability (non-mutating)
  const auditLogger = new JsonlAuditLogger(paths.auditLogFile, secrets);
  const auditCheck = await auditLogger.checkWritable();
  checks.push(
    sanitizeCheck(
      {
        id: "audit_log",
        label: "Audit log writability",
        status: auditCheck.writable ? "pass" : "fail",
        message: auditCheck.message,
      },
      secrets,
    ),
  );

  // 7. Provider capabilities summary
  if (capabilities !== undefined) {
    checks.push({
      id: "capabilities",
      label: "Provider capabilities",
      status: "pass",
      message: `conflictCheck=${capabilities.conflictCheck}, assignmentGuarantee=${capabilities.assignmentGuarantee}, checkpoints=${capabilities.checkpoints}.`,
    });
  }

  const ok = checks.every((c) => c.status !== "fail");

  return {
    ok,
    activeProfile: profile.name,
    provider: profile.provider,
    access: profile.access,
    ...(databasePath !== undefined ? { databasePath } : {}),
    backupGuide: profile.provider === "vikunja" ? `${BACKUP_GUIDE_DOC_PATH}#vikunja` : BACKUP_GUIDE_DOC_PATH,
    checks,
    ...(capabilities !== undefined ? { capabilities } : {}),
  };
}

export function formatDoctorHuman(report: DoctorReport): string {
  const lines: string[] = [
    `FaberSEP Board — Doctor (${report.ok ? "OK" : "ISSUES FOUND"})`,
    "",
    `Active profile: ${report.activeProfile ?? "none"}`,
    `Provider:       ${report.provider ?? "none"}`,
    `Access:         ${report.access ?? "none"}`,
  ];

  if (report.databasePath !== undefined) {
    lines.push(`Database path:  ${report.databasePath}`);
  }
  lines.push(`Backup guide:   ${report.backupGuide}`);
  lines.push("");
  lines.push("Checks:");

  for (const check of report.checks) {
    const tag = check.status.toUpperCase().padEnd(4, " ");
    lines.push(`  [${tag}] ${check.label}: ${check.message}`);
  }

  return lines.join("\n");
}
