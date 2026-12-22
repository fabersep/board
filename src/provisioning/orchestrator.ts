import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { loadCredential, saveCredential } from "../config/credentials.js";
import { resolveBoardPaths, resolveContainedPath, type PathResolverOptions } from "../config/paths.js";
import { ensurePrivateDir, ensurePrivateFile, writePrivateFileAtomic } from "../config/permissions.js";
import { loadBoardConfig, activateProfile } from "../config/store.js";
import { BoardError, getErrorMessage, isBoardError } from "../domain/errors.js";
import type { AccessMode, ConnectionProfile } from "../domain/types.js";
import { getOwnershipBoundaryText } from "../domain/validation.js";
import { BACKUP_GUIDE_DOC_PATH } from "../providers/registry.js";
import { VikunjaProvider } from "../providers/vikunja/provider.js";
import {
  assertRegistrationDisabled,
  type BootstrapResult,
  bootstrapStarterProject,
  createScopedToken,
  loginForBootstrap,
  waitForReady,
} from "./bootstrap.js";
import { matchesManagedProfile } from "./connection.js";
import { getInstallMethods } from "./methods.js";
import { currentPlatform, VIKUNJA_RELEASE } from "./plans.js";
import { assertStorageWritable, isLoopbackPortFree, pathExists, verifyUserOnlyFile } from "./preflight.js";
import { loadManagedRecord, saveManagedRecord, type ManagedRecord } from "./state.js";
import type { InstallMode, InstallPlanDetails, ProvisioningContext, ProvisioningMethod, StorageLocations } from "./types.js";

/**
 * `faber-board init --provider vikunja --install <native|compose>` (FR-12).
 *
 * Order: choose a qualified method → read-only preflight → preview or a single
 * confirmation → private credentials → method install and first account → readiness
 * → registration check → idempotent bootstrap → verification → activation.
 * The config file is written only after verification, so any failure keeps the
 * previously active connection (AC-99).
 */

export const DEFAULT_MANAGED_PORT = 3456;
export const DEFAULT_SETUP_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_PROFILE = "local-vikunja";
const MANAGED_USERNAME = "boardlocal";

export const SAFE_ALTERNATIVES =
  "You can keep using Local SQLite (`faber-board init`) or connect an existing Vikunja server (`faber-board init --provider vikunja --url <address> --project <id>`).";

export interface ProvisionOptions {
  readonly mode?: InstallMode;
  readonly port?: number;
  readonly access?: AccessMode;
  readonly profileName?: string;
  readonly preview?: boolean;
  readonly confirm: (plan: ProvisionPlan) => Promise<boolean>;
  readonly methods?: readonly ProvisioningMethod[];
  readonly platform?: string;
  readonly setupTimeoutMs?: number;
  readonly pathOptions?: PathResolverOptions;
}

export interface ProvisionPlan {
  readonly mode: InstallMode;
  readonly method: string;
  readonly profileName: string;
  readonly resuming: boolean;
  readonly access: AccessMode;
  readonly localUrl: string;
  readonly instanceDir: string;
  readonly loginFile: string;
  readonly details: InstallPlanDetails;
}

export type ProvisionResult =
  | { readonly status: "preview"; readonly plan: ProvisionPlan }
  | { readonly status: "cancelled"; readonly plan: ProvisionPlan; readonly message: string }
  | {
      readonly status: "ready";
      readonly plan: ProvisionPlan;
      readonly profileName: string;
      readonly localUrl: string;
      readonly loginFile: string;
      readonly projectKey: string;
      readonly storage: StorageLocations;
      readonly created: readonly string[];
      readonly reused: boolean;
      readonly ownershipBoundary: string;
      readonly backupGuide: string;
    };

function chooseMethod(
  methods: readonly ProvisioningMethod[],
  platform: string,
  requested: InstallMode | undefined,
  record: ManagedRecord | null,
): ProvisioningMethod {
  if (record !== null) {
    if (requested !== undefined && requested !== record.mode) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `Profile "${record.profileName}" was installed with ${record.mode}; a repeat setup reuses that method and its data.`,
      });
    }
    const original = methods.find((m) => m.mode === record.mode);
    if (original === undefined) {
      throw new BoardError({
        code: "UNSUPPORTED_OPERATION",
        message: `The original ${record.mode} method is not available in this release. Its data in ${record.instanceDir} was left untouched.`,
      });
    }
    return original;
  }
  // Each method is qualified on its own; unqualified or manual-first-access methods are hidden (AC-108, AC-132).
  const offered = methods.filter((m) => {
    const q = m.qualification(platform);
    return q.qualified && q.automaticFirstAccess;
  });
  if (offered.length === 0) {
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: `No local Vikunja installation method is qualified for ${platform} in this release. ${SAFE_ALTERNATIVES}`,
    });
  }
  if (requested === undefined) {
    if (offered.length === 1 && offered[0] !== undefined) return offered[0];
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Choose an installation method: ${offered.map((m) => m.mode.replace("install-", "")).join(", ")}.`,
    });
  }
  const chosen = offered.find((m) => m.mode === requested);
  if (chosen === undefined) {
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: `${requested} is not qualified for ${platform}. Qualified methods: ${offered.map((m) => m.mode).join(", ")}. ${SAFE_ALTERNATIVES}`,
    });
  }
  return chosen;
}

async function readLogin(loginFile: string): Promise<{ username: string; password: string }> {
  const parsed = JSON.parse(await fs.readFile(loginFile, "utf8")) as { username?: unknown; password?: unknown };
  if (typeof parsed.username !== "string" || typeof parsed.password !== "string") {
    throw new BoardError({ code: "CONFIG_INVALID", message: `Initial credentials file ${loginFile} is incomplete.` });
  }
  return { username: parsed.username, password: parsed.password };
}

async function tokenStillValid(baseUrl: string, credentialsDir: string, ref: string, username: string): Promise<boolean> {
  let token: string;
  try {
    token = await loadCredential(credentialsDir, ref);
  } catch (err: unknown) {
    if (isBoardError(err) && err.code === "CONFIG_INVALID") return false;
    throw err;
  }
  const res = await fetch(`${baseUrl}/api/v1/user`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (res.status === 401 || res.status === 403) return false;
  if (!res.ok) throw new BoardError({ code: "PROVIDER_ERROR", message: `Could not verify the existing credential (HTTP ${res.status}).` });
  return ((await res.json()) as { username?: unknown }).username === username;
}

/** Both shipped methods keep the pinned Vikunja release's SQLite database locally. */
async function firstAccountExists(database: string, username: string): Promise<boolean> {
  if (!(await pathExists(database))) return false;
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const migrated = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'users'").get();
    return migrated !== undefined && db.prepare("SELECT 1 FROM users WHERE username = ?").get(username) !== undefined;
  } finally {
    db.close();
  }
}

export async function runProvisionCommand(options: ProvisionOptions): Promise<ProvisionResult> {
  const paths = resolveBoardPaths(options.pathOptions);
  const platform = options.platform ?? currentPlatform();
  const profileName = options.profileName ?? DEFAULT_PROFILE;
  const config = await loadBoardConfig(paths.configFile);
  let record = await loadManagedRecord(paths.stateDir, profileName);
  const method = chooseMethod(options.methods ?? getInstallMethods(), platform, options.mode, record);

  const existingProfile = config?.profiles[profileName];
  if (existingProfile !== undefined && (record === null || !matchesManagedProfile(existingProfile, record))) {
    throw new BoardError({
      code: "CONFLICT",
      message: `Profile "${profileName}" already exists and was not created by this installer. Choose another --profile; the existing profile is unchanged.`,
    });
  }

  const port = record?.port ?? options.port ?? DEFAULT_MANAGED_PORT;
  const instanceDir = record?.instanceDir ?? resolveContainedPath(path.join(paths.dataDir, "managed"), profileName);
  const baseUrl = `http://127.0.0.1:${port}`;
  const loginFile = record?.loginFile ?? resolveContainedPath(paths.credentialsDir, `managed-${profileName}-login.json`);
  const ctx: ProvisioningContext = { profileName, instanceDir, port, baseUrl, platform };

  // ---- Read-only preflight: nothing below creates or changes anything.
  await assertStorageWritable(paths.dataDir);
  await assertStorageWritable(paths.credentialsDir);
  if (record === null) {
    if (await pathExists(instanceDir)) {
      throw new BoardError({
        code: "CONFLICT",
        message: `${instanceDir} already exists but was not created by Board's installer. It was left untouched.`,
      });
    }
    if (!(await isLoopbackPortFree(port))) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Port ${port} on 127.0.0.1 is already in use. Nothing was created; choose another port with --port.`,
      });
    }
  } else {
    const status = await method.identify(ctx, record.identity);
    if (status.state === "ambiguous") {
      throw new BoardError({
        code: "CONFLICT",
        message: `Cannot confirm that the service at ${baseUrl} is Board's managed instance (${status.reason}). Board did not stop, start, reuse or send credentials to it.`,
      });
    }
    if (status.state === "absent" && record.steps.accountCreated) {
      throw new BoardError({
        code: "CONFLICT",
        message: `The managed instance's data in ${instanceDir} is missing. Board will not replace it with a new empty instance.`,
      });
    }
    if (status.state !== "owned-running" && !(await isLoopbackPortFree(port))) {
      throw new BoardError({
        code: "CONFLICT",
        message: `Port ${port} is now used by another service. Board did not touch it; free the port and retry.`,
      });
    }
  }
  const runtime = await method.preflight(ctx);
  if (!runtime.available) {
    throw new BoardError({
      code: "UNSUPPORTED_OPERATION",
      message: `${method.displayName} is unavailable: ${runtime.reason ?? "preflight failed"}. ${SAFE_ALTERNATIVES}`,
    });
  }

  const plan: ProvisionPlan = {
    mode: method.mode,
    method: method.displayName,
    profileName,
    resuming: record !== null,
    access: options.access ?? existingProfile?.access ?? "read",
    localUrl: baseUrl,
    instanceDir,
    loginFile,
    details: method.describe(ctx),
  };
  if (options.preview === true) {
    return { status: "preview", plan };
  }
  if (!(await options.confirm(plan))) {
    return { status: "cancelled", plan, message: "Setup cancelled; nothing was created." };
  }

  // ---- Execution: each step is recorded so a retry resumes without duplicates.
  const created: string[] = [...(record?.created ?? [])];
  const persist = async (next: ManagedRecord): Promise<ManagedRecord> => {
    await saveManagedRecord(paths.stateDir, next);
    return next;
  };
  const now = new Date().toISOString();
  const fresh = record === null;
  record ??= await persist({
    schemaVersion: 1,
    profileName,
    mode: method.mode,
    version: VIKUNJA_RELEASE.version,
    port,
    baseUrl,
    instanceDir,
    storage: method.storage(ctx),
    username: MANAGED_USERNAME,
    loginFile,
    credentialRef: `managed-${crypto.randomUUID()}`,
    steps: { prepared: false, accountCreated: false, bootstrapped: false, activated: false },
    identity: null,
    projectId: null,
    viewId: null,
    created,
    createdAt: now,
    updatedAt: now,
  });

  const resume = `Resume with \`faber-board init --provider vikunja --install ${method.mode.replace("install-", "")} --profile ${profileName}\`.`;
  try {
    await ensurePrivateDir(paths.credentialsDir);
    // Persist and verify the initial credentials before any account exists (AC-129, AC-130).
    if (!(await pathExists(loginFile))) {
      const password = `${crypto.randomBytes(24).toString("base64url")}!Aa1`;
      await writePrivateFileAtomic(loginFile, `${JSON.stringify({ url: baseUrl, username: record.username, password }, null, 2)}\n`);
      created.push(`initial credentials file ${loginFile}`);
    }
    await verifyUserOnlyFile(loginFile);

    if (!record.steps.prepared) {
      await method.prepare(ctx);
      created.push(`${method.displayName} files in ${instanceDir}`);
      record = await persist({ ...record, steps: { ...record.steps, prepared: true }, created });
    }
    const status = await method.identify(ctx, record.identity);
    if (status.state === "ambiguous") {
      throw new BoardError({ code: "CONFLICT", message: `Managed instance identity is ambiguous (${status.reason}).` });
    }
    const reused = status.state === "owned-running";
    if (!record.steps.accountCreated) {
      const accountExists = !fresh && await firstAccountExists(record.storage.database, record.username);
      if (!accountExists) {
        if (reused) throw new BoardError({ code: "CONFLICT", message: "Cannot create an unconfirmed account while the managed service is running." });
        await method.createFirstAccount(ctx, loginFile);
        created.push(`first private account "${record.username}"`);
      }
      record = await persist({ ...record, steps: { ...record.steps, accountCreated: true }, created });
    }

    const beforeStart = record;
    const identity =
      status.state === "owned-running"
        ? status.identity
        : await method.start(ctx, async (early) => {
            record = await persist({ ...beforeStart, identity: early, created });
          });
    record = await persist({ ...record, identity, created });

    await waitForReady(baseUrl, VIKUNJA_RELEASE.version, options.setupTimeoutMs ?? DEFAULT_SETUP_TIMEOUT_MS);
    const verified = await method.identify(ctx, identity);
    if (verified.state !== "owned-running") {
      throw new BoardError({ code: "CONFLICT", message: "The started Vikunja service could not be verified as Board's instance." });
    }
    await assertRegistrationDisabled(baseUrl);

    const username = record.username;
    const hasToken = await tokenStillValid(baseUrl, paths.credentialsDir, record.credentialRef, username);
    let boot: BootstrapResult;
    let newToken: string | undefined;
    if (
      hasToken && record.steps.bootstrapped &&
      existingProfile?.remoteProjectId !== undefined && existingProfile.remoteViewId !== undefined
    ) {
      boot = {
        projectId: existingProfile.remoteProjectId,
        viewId: existingProfile.remoteViewId,
        projectKey: existingProfile.projectKey,
        stageMapping: existingProfile.stageMapping,
        username,
      };
    } else {
      const login = await readLogin(loginFile);
      const jwt = await loginForBootstrap(baseUrl, login.username, login.password);
      boot = await bootstrapStarterProject(baseUrl, jwt, username, record, async (projectId, viewId) => {
        if (record === null) throw new BoardError({ code: "CONFIG_INVALID", message: "Missing setup record." });
        record = await persist({ ...record, projectId, viewId, created });
      });
      if (!record.steps.bootstrapped) created.push(`starter project ${boot.projectKey} with a mapped Kanban view`);
      record = await persist({ ...record, steps: { ...record.steps, bootstrapped: true }, created });
      if (!hasToken) {
        newToken = await createScopedToken(baseUrl, jwt, `faber-board ${profileName}`);
      }
    }
    const activeCredentialRef = record.credentialRef;

    // Verify authenticated project access and mappings before activating (FR-12 Verify).
    const provider = new VikunjaProvider({
      baseUrl,
      loadToken: async () => newToken ?? loadCredential(paths.credentialsDir, activeCredentialRef),
      projectId: boot.projectId,
      viewId: boot.viewId,
      projectKey: boot.projectKey,
      identity: username,
    });
    const health = await provider.checkHealth(boot.stageMapping);
    if (!health.reachable || !health.credentialValid) {
      throw new BoardError({ code: "PROVIDER_ERROR", message: `Verification failed: ${health.message}` });
    }

    if (newToken !== undefined) await saveCredential(paths.credentialsDir, activeCredentialRef, newToken);

    const profile: ConnectionProfile = {
      name: profileName,
      provider: "vikunja",
      mode: method.mode,
      access: plan.access,
      identity: username,
      projectKey: boot.projectKey,
      stageMapping: boot.stageMapping,
      baseUrl,
      credentialRef: activeCredentialRef,
      remoteProjectId: boot.projectId,
      remoteViewId: boot.viewId,
      createdAt: record.createdAt,
      updatedAt: new Date().toISOString(),
    };
    await ensurePrivateDir(paths.configDir);
    await ensurePrivateDir(paths.stateDir);
    await ensurePrivateFile(paths.auditLogFile);
    await activateProfile(paths.configFile, profile, existingProfile);
    record = await persist({ ...record, credentialRef: activeCredentialRef, steps: { ...record.steps, activated: true }, created });

    return {
      status: "ready",
      plan,
      profileName,
      localUrl: baseUrl,
      loginFile,
      projectKey: boot.projectKey,
      storage: method.storage(ctx),
      created,
      reused,
      ownershipBoundary: getOwnershipBoundaryText("vikunja", username),
      backupGuide: `${BACKUP_GUIDE_DOC_PATH}#vikunja`,
    };
  } catch (err: unknown) {
    await persist({ ...record, created }).catch(() => undefined);
    throw new BoardError({
      code: isBoardError(err) ? err.code : "PROVIDER_ERROR",
      message: `Local Vikunja setup stopped: ${getErrorMessage(err)} The previously active connection is unchanged. Created so far: ${created.length > 0 ? created.join("; ") : "nothing"}. ${resume}`,
      cause: err,
    });
  }
}

export function formatProvisionHuman(result: ProvisionResult): string {
  const { plan } = result;
  const planLines = [
    `Method:        ${plan.method}${plan.resuming ? " (resuming this profile's existing install)" : ""}`,
    `Upstream:      ${plan.details.upstream} (${plan.details.version}, ${plan.details.artifact})`,
    `License:       ${plan.details.licenseName} (${plan.details.licenseUrl})`,
    `Downloads:     ${plan.details.downloads.length > 0 ? plan.details.downloads.join(", ") : "none"}`,
    `Services:      ${plan.details.services.join(", ")}`,
    `Local URL:     ${plan.localUrl} (${plan.details.networkExposure})`,
    `Storage:       ${plan.details.storage.join(", ")}`,
    `Credentials:   ${plan.loginFile} (user-only)`,
    `Profile:       ${plan.profileName}`,
    `Access:        ${plan.access}`,
  ];
  if (result.status === "preview") {
    return ["FaberSEP Board — Local Vikunja Setup Preview (nothing is downloaded, started or written)", "", ...planLines].join("\n");
  }
  if (result.status === "cancelled") {
    return result.message;
  }
  return [
    "FaberSEP Board — Local Vikunja Ready",
    "",
    `Open:          ${result.localUrl}`,
    `Sign-in file:  ${result.loginFile} (readable only by you)`,
    `Profile:       ${result.profileName} (active), project ${result.projectKey}`,
    `Access:        ${plan.access}`,
    `Database:      ${result.storage.database}`,
    `Attachments:   ${result.storage.attachments}`,
    `Stop:          ${plan.details.stopProcedure}`,
    `Start again:   ${plan.details.startProcedure}`,
    `Created:       ${result.created.length > 0 ? result.created.join("; ") : "nothing new (reused existing install)"}`,
    "",
    `Ownership:     ${result.ownershipBoundary}`,
    `Backup guide:  ${result.backupGuide}`,
  ].join("\n");
}
