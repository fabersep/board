import { credentialFile } from "../config/credentials.js";
import { JsonlAuditLogger } from "../audit/logger.js";
import { resolveBoardPaths, type PathResolverOptions } from "../config/paths.js";
import { checkPrivatePermissions } from "../config/permissions.js";
import { loadBoardConfig } from "../config/store.js";
import { getErrorMessage } from "../domain/errors.js";
import { collectEnvSecrets, redactText } from "../domain/redact.js";
import {
  CANONICAL_STAGES,
  type ProviderKind,
  type ConnectionProfile,
  type DiagnosticCheck,
  type DoctorReport,
  type ProviderCapabilities,
} from "../domain/types.js";
import type { BoardProvider } from "../providers/contract.js";
import { BACKUP_GUIDE_URL } from "../providers/registry.js";
import { unencryptedNetwork } from "../providers/vikunja/http.js";
import { LocalSqliteProvider } from "../providers/sqlite/provider.js";
import { identifyManagedService, matchesManagedProfile } from "../provisioning/connection.js";
import { loadManagedRecord, type ManagedRecord } from "../provisioning/state.js";
import { checkPins } from "./pins.js";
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

const BACKUP_SECTIONS: Readonly<Record<ProviderKind, string>> = { sqlite: "", vikunja: "#vikunja", github: "#github-issues" };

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
      backupGuide: BACKUP_GUIDE_URL,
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
      backupGuide: BACKUP_GUIDE_URL,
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
      backupGuide: BACKUP_GUIDE_URL,
      checks,
    };
  }

  checks.push({
    id: "config",
    label: "Configuration",
    status: "pass",
    message: `Loaded valid configuration (${paths.configFile}); active profile "${profile.name}".`,
  });

  const network = profile.baseUrl !== undefined && URL.canParse(profile.baseUrl) ? unencryptedNetwork(profile.baseUrl) : null;
  if (network !== null) {
    checks.push({
      id: "encryption",
      label: "Connection encryption",
      status: network === "private" ? "pass" : "warn",
      message: network === "private"
        ? `${profile.baseUrl} is not encrypted; the API token is readable on this private network.`
        : `${profile.baseUrl} is a remote address without encryption; others may read the API token. Use HTTPS where possible.`,
    });
  }

  // Managed installs: report where the data lives and how to resume (AC-131).
  let managed: ManagedRecord | null = null;
  let service: DiagnosticCheck | undefined;
  if (profile.mode === "install-native" || profile.mode === "install-compose") {
    try {
      const record = await loadManagedRecord(paths.stateDir, profile.name);
      managed = record;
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
      service = record !== null && matchesManagedProfile(profile, record)
        ? await checkManagedService(record)
        : { id: "managed_service", label: "Managed service", status: "fail", message: "The profile does not match a managed setup record." };
      checks.push(service);
    } catch (err: unknown) {
      service = { id: "managed_service", label: "Managed service", status: "fail", message: getErrorMessage(err) };
      checks.push(service);
    }
  }

  // 2. Connectivity & 3. Credentials & Capabilities
  let capabilities: ProviderCapabilities | undefined;
  let databasePath: string | undefined = profile.databasePath;

  const factory =
    options.providerFactory ?? ((p: ConnectionProfile) => createDefaultProvider(p, options.pathOptions));
  let provider: DoctorProvider | null = null;
  try {
    if (service !== undefined && service.status !== "pass") {
      throw new Error("Managed service verification did not pass. See its status for recovery instructions.");
    }
    provider = factory(profile);
    capabilities = provider.getCapabilities();
    const health = await provider.checkHealth(profile.stageMapping, profile.projectKey);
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
    if (health.unmappedColumns !== undefined && health.unmappedColumns.length > 0) {
      const columns = health.unmappedColumns
        .map((column) => `${column.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "")} (${column.cardCount} cards)`)
        .join(", ");
      checks.push(
        sanitizeCheck(
          {
            id: "unmapped_columns",
            label: "Unmapped columns",
            status: "warn",
            message: `Cards in columns without a stage: ${columns}. List them with \`faber-board list --stage unmapped --profile ${profile.name}\`.`,
          },
          secrets,
        ),
      );
    }
    if (health.missingLabels !== undefined) {
      const missing = health.missingLabels.join(", ");
      checks.push({
        id: "labels",
        label: "Stage and priority labels",
        status: missing === "" ? "pass" : "warn",
        message: missing === ""
          ? "All stage and priority labels exist."
          : `Missing in the repository: ${missing}. Run \`faber-board init\` and give this connection write access to create them.`,
      });
    }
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
            ? profile.access === "write"
              ? "Credentials verified (profile access: write; the provider's write permission was not tested)."
              : "Credentials verified (profile access: read)."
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

  // 4. Stage mappings
  checks.push(evaluateStageMappings(profile));

  // 5. Private storage permissions
  const pathsToCheck = [
    paths.configDir,
    paths.configFile,
    ...(databasePath !== undefined ? [databasePath] : []),
    paths.auditLogFile,
    ...(profile.credentialRef !== undefined ? [paths.credentialsDir, credentialFile(paths.credentialsDir, profile.credentialRef)] : []),
    ...(managed !== null ? [managed.loginFile, managed.instanceDir] : []),
  ];
  const permResults = await Promise.all(pathsToCheck.map((p) => checkPrivatePermissions(p)));
  const insecure = permResults.filter((r) => r.exists && !r.secure);
  const missingPermPaths = permResults.filter((r) => !r.exists);

  if (process.platform === "win32") {
    checks.push({ id: "permissions", label: "Private storage permissions", status: "warn", message: "Board cannot verify current-user-only Windows ACLs." });
  } else if (insecure.length > 0) {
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

  // 8. Workflow pins in the AI tools that use Board
  const pins = await checkPins(options.pathOptions);
  if (pins !== null) checks.push(pins);

  const ok = checks.every((c) => c.status !== "fail");

  return {
    ok,
    activeProfile: profile.name,
    provider: profile.provider,
    access: profile.access,
    ...(databasePath !== undefined ? { databasePath } : {}),
    backupGuide: `${BACKUP_GUIDE_URL}${BACKUP_SECTIONS[profile.provider]}`,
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

/**
 * Read-only status of a managed service (FR-12 Lifecycle). It verifies the recorded
 * identity and never starts, stops or changes the service.
 */
async function checkManagedService(record: ManagedRecord): Promise<DiagnosticCheck> {
  const label = "Managed service";
  const resume = `repeat \`faber-board init --provider vikunja --install ${record.mode.replace("install-", "")} --profile ${record.profileName}\` to start it again`;
  try {
    const { status, method, context } = await identifyManagedService(record);
    switch (status.state) {
      case "owned-running":
        return {
          id: "managed_service",
          label,
          status: "pass",
          message: `Running at ${record.baseUrl} as verified process ${status.identity.pid ?? status.identity.ref}. To stop it: ${status.identity.pid === undefined ? method.describe(context).stopProcedure : `kill ${status.identity.pid}`}. Later, ${resume}.`,
          details: { pid: status.identity.pid ?? null, startedAt: status.identity.startedAt },
        };
      case "owned-stopped":
        return { id: "managed_service", label, status: "warn", message: `Stopped. Data is kept; ${resume}.` };
      case "absent":
        return { id: "managed_service", label, status: "fail", message: `The managed files in ${record.instanceDir} are missing. Board will not create a replacement instance.` };
      case "ambiguous":
        return { id: "managed_service", label, status: "fail", message: `Cannot verify the service at ${record.baseUrl}: ${status.reason}. Board will not stop, start or reuse it.` };
    }
  } catch (err: unknown) {
    return { id: "managed_service", label, status: "fail", message: getErrorMessage(err) };
  }
}
