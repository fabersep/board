import { assertUnmanagedProfileName } from "../provisioning/state.js";
import { unlink } from "node:fs/promises";
import { withFileLock } from "../audit/lock.js";
import { randomUUID } from "node:crypto";
import { assertCredentialStorageSupported, credentialFile, saveCredential } from "../config/credentials.js";
import { resolveBoardPaths, type BoardPaths, type PathResolverOptions } from "../config/paths.js";
import { ensurePrivateDir, ensurePrivateFile } from "../config/permissions.js";
import { loadBoardConfig, activateProfile } from "../config/store.js";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import {
  CANONICAL_STAGES,
  type AccessMode,
  type CanonicalStage,
  type ConnectionProfile,
  type StageMapping,
} from "../domain/types.js";
import { getOwnershipBoundaryText, validateStage } from "../domain/validation.js";
import { BACKUP_GUIDE_DOC_PATH } from "../providers/registry.js";
import { normalizeVikunjaBaseUrl, parseVikunjaAddress, unencryptedNetwork, VikunjaHttp } from "../providers/vikunja/http.js";

/**
 * Connect an existing Vikunja project (FR-03, AC-90, AC-112, AC-118).
 *
 * Only reads the server: no account, project, view, bucket, service or sample card is
 * created or modified. The token is stored in user-only storage, never in config.
 */

export interface VikunjaConnectOptions {
  readonly baseUrl: string;
  /** The user accepts plain HTTP if this address is remote (AC-209). */
  readonly allowInsecureHttp?: boolean;
  /** Resolves the API token only after the address passed validation (AC-112). */
  readonly readToken: () => Promise<string>;
  /** Numeric project id or exact project identifier. */
  readonly project: string;
  readonly viewId?: number;
  /** Explicit stage → bucket (id or exact title) overrides. */
  readonly mappings?: Readonly<Record<string, string>>;
  /** Take `mappings` as the whole mapping, without suggestions. */
  readonly exactMappings?: boolean;
  /** Refuse to activate when another profile became active since the plan was shown. */
  readonly expectedActiveProfile?: string;
  readonly profileName?: string;
  readonly projectKey?: string;
  readonly access?: AccessMode;
  readonly preview?: boolean;
  readonly pathOptions?: PathResolverOptions;
  readonly timeoutMs?: number;
  readonly verifyPlan?: (binding: VikunjaBinding, previous: ConnectionProfile | undefined) => void;
}

export interface VikunjaConnectPreview {
  readonly preview: true;
  readonly provider: "vikunja";
  readonly profileName: string;
  readonly baseUrl: string;
  readonly unencrypted?: "private" | "remote";
  readonly project: string;
  readonly access: AccessMode;
  readonly configFile: string;
  readonly credentialsDir: string;
  readonly actions: readonly string[];
  readonly backupGuide: string;
}

export interface VikunjaConnectResult {
  readonly preview: false;
  readonly provider: "vikunja";
  readonly profileName: string;
  readonly baseUrl: string;
  readonly unencrypted?: "private" | "remote";
  readonly projectId: number;
  readonly projectTitle: string;
  readonly projectKey: string;
  readonly viewId: number;
  readonly viewTitle: string;
  readonly identity: string;
  readonly access: AccessMode;
  readonly stageMapping: StageMapping;
  readonly bucketTitles: Readonly<Record<string, string>>;
  readonly unmappedStages: readonly CanonicalStage[];
  readonly unmappedBuckets: readonly string[];
  readonly configFile: string;
  readonly backupGuide: string;
  readonly backupNote: string;
  readonly ownershipBoundary: string;
  readonly boardUrl: string;
  readonly warnings?: readonly string[];
}

interface VProject {
  readonly id: number;
  readonly title: string;
  readonly identifier: string;
}

interface VView {
  readonly id: number;
  readonly title: string;
  readonly view_kind: string;
  readonly done_bucket_id: number;
}

interface VBucket {
  readonly id: number;
  readonly title: string;
}

const NAME_HINTS: Readonly<Record<CanonicalStage, readonly string[]>> = {
  ideas: ["ideas", "idea"],
  backlog: ["backlog", "to-do", "todo", "to do", "open"],
  ready: ["ready", "next", "up next"],
  in_progress: ["doing", "in progress", "in-progress", "wip"],
  in_review: ["review", "in review", "pr review", "code review"],
  waiting_human: ["waiting", "waiting on owner", "waiting for human", "blocked"],
  waiting_release: ["waiting to publish", "waiting for release", "release"],
  done: ["done", "completed", "finished"],
  cancelled: ["cancelled", "canceled", "won't do", "wont do"],
};

export const VIKUNJA_BACKUP_NOTE =
  "Vikunja owns this board's data. Back up the Vikunja database and attachment files with the Vikunja procedure (even if it uses SQLite internally), or confirm it with the server operator.";

export const PROJECT_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,15}$/;

function resolveBucket(buckets: readonly VBucket[], ref: string, stage: string): VBucket {
  const byId = /^\d+$/.test(ref) ? buckets.find((b) => String(b.id) === ref) : undefined;
  if (byId !== undefined) return byId;
  const byTitle = buckets.filter((b) => b.title === ref);
  if (byTitle.length === 1 && byTitle[0] !== undefined) return byTitle[0];
  throw new BoardError({
    code: "INVALID_ARGUMENT",
    message: `Cannot map ${stage} to "${ref}": ${byTitle.length > 1 ? "several buckets share that title; use its id" : "no such bucket"}. Buckets: ${buckets.map((b) => `${b.id}=${b.title}`).join(", ")}.`,
  });
}

/** Suggest a mapping from bucket names and the view's done bucket; explicit choices win. */
export function buildStageMapping(
  buckets: readonly VBucket[],
  doneBucketId: number,
  overrides: Readonly<Record<string, string>>,
  /** Use only the given choices and suggest nothing for the other stages. */
  exact = false,
): StageMapping {
  const mapping: Partial<Record<CanonicalStage, string>> = {};
  const used = new Set<number>();
  for (const [rawStage, ref] of Object.entries(overrides)) {
    const stage = validateStage(rawStage);
    const bucket = resolveBucket(buckets, ref, stage);
    mapping[stage] = String(bucket.id);
    used.add(bucket.id);
  }
  if (exact) return mapping;
  if (mapping.done === undefined && doneBucketId > 0 && buckets.some((b) => b.id === doneBucketId) && !used.has(doneBucketId)) {
    mapping.done = String(doneBucketId);
    used.add(doneBucketId);
  }
  for (const stage of CANONICAL_STAGES) {
    if (mapping[stage] !== undefined) continue;
    const match = buckets.find((b) => !used.has(b.id) && NAME_HINTS[stage].includes(b.title.trim().toLowerCase()));
    if (match !== undefined) {
      mapping[stage] = String(match.id);
      used.add(match.id);
    }
  }
  return mapping;
}

export interface VikunjaBinding {
  readonly project: VProject;
  readonly view: VView;
  readonly buckets: readonly VBucket[];
  readonly stageMapping: StageMapping;
  readonly identity: string;
}

export async function loadKanbanViews(http: VikunjaHttp, projectId: number): Promise<readonly VView[]> {
  return ((await http.get<VView[] | null>(`/projects/${projectId}/views`)).data ?? [])
    .filter((view) => view.view_kind === "kanban");
}

export async function loadVikunjaBinding(
  http: VikunjaHttp, project: VProject, view: VView, identity: string,
  overrides: Readonly<Record<string, string>>,
  exact = false,
): Promise<VikunjaBinding> {
  const buckets = (await http.get<VBucket[] | null>(`/projects/${project.id}/views/${view.id}/buckets`)).data ?? [];
  return { project, view, buckets, identity, stageMapping: buildStageMapping(buckets, view.done_bucket_id, overrides, exact) };
}

export function suggestVikunjaKey(project: VProject): string {
  return PROJECT_KEY_RE.test(project.identifier) ? project.identifier : `VK${project.id}`;
}

export async function listVikunjaProjects(http: VikunjaHttp, page: number) {
  const result = await http.get<VProject[] | null>(`/projects?page=${page}&per_page=50`);
  return { projects: result.data ?? [], hasNext: page < (result.totalPages ?? 1) };
}

async function resolveProject(http: VikunjaHttp, ref: string): Promise<VProject> {
  const trimmed = ref.trim();
  if (/^\d+$/.test(trimmed)) {
    return (await http.get<VProject>(`/projects/${trimmed}`)).data;
  }
  const found = (await http.get<VProject[] | null>(`/projects?s=${encodeURIComponent(trimmed)}&per_page=50`)).data ?? [];
  const matches = found.filter((p) => p.identifier === trimmed || p.title === trimmed);
  if (matches.length === 1 && matches[0] !== undefined) return matches[0];
  throw new BoardError({
    code: matches.length > 1 ? "INVALID_ARGUMENT" : "NOT_FOUND",
    message:
      matches.length > 1
        ? `Several Vikunja projects match "${trimmed}"; pass the numeric project id.`
        : `No accessible Vikunja project matches "${trimmed}". Board never creates projects; ask the operator for access.`,
  });
}

export async function runVikunjaConnectCommand(
  options: VikunjaConnectOptions,
): Promise<VikunjaConnectPreview | VikunjaConnectResult> {
  const insecureHttpConsent = options.allowInsecureHttp === true ? parseVikunjaAddress(options.baseUrl) : undefined;
  const baseUrl = normalizeVikunjaBaseUrl(options.baseUrl, insecureHttpConsent);
  const network = unencryptedNetwork(baseUrl);
  const unencrypted = network === null ? {} : { unencrypted: network };
  const consent = network === "remote" && insecureHttpConsent !== undefined ? { insecureHttpConsent } : {};
  const paths = resolveBoardPaths(options.pathOptions);
  const profileName = options.profileName ?? "vikunja";
  await assertUnmanagedProfileName(paths.stateDir, profileName);
  const access: AccessMode = options.access ?? "read";

  const existing = await loadBoardConfig(paths.configFile);
  const previous = existing?.profiles[profileName];
  if (previous !== undefined && (previous.provider !== "vikunja" || previous.mode !== "connect")) {
    throw new BoardError({
      code: "CONFLICT",
      message: `Profile "${profileName}" belongs to another setup. Choose a different --profile for this connection.`,
    });
  }

  if (options.preview === true) {
    return {
      preview: true,
      provider: "vikunja",
      profileName,
      baseUrl,
      ...unencrypted,
      project: options.project,
      access,
      configFile: paths.configFile,
      credentialsDir: paths.credentialsDir,
      actions: [
        "Read the account, project, Kanban views and buckets (no server changes).",
        "Store the API token in user-only credential storage.",
        `Add or update profile "${profileName}" and make it active; other profiles stay unchanged.`,
      ],
      backupGuide: BACKUP_GUIDE_DOC_PATH,
    };
  }

  assertCredentialStorageSupported();
  const token = (await options.readToken()).trim();
  if (token.length === 0) {
    throw new BoardError({ code: "INVALID_ARGUMENT", message: "A Vikunja API token is required." });
  }
  const http = new VikunjaHttp({ baseUrl, ...consent, token, ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}) });

  const me = (await http.get<{ id: number; username: string }>("/user")).data;
  const project = await resolveProject(http, options.project);
  const views = await loadKanbanViews(http, project.id);
  if (views.length === 0) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Project "${project.title}" has no Kanban view. The Vikunja operator must configure one before connecting; Board does not create views.`,
    });
  }
  let view: VView | undefined;
  if (options.viewId !== undefined) {
    view = views.find((v) => v.id === options.viewId);
    if (view === undefined) {
      throw new BoardError({
        code: "INVALID_ARGUMENT",
        message: `View ${options.viewId} is not a Kanban view of "${project.title}". Kanban views: ${views.map((v) => `${v.id}=${v.title}`).join(", ")}.`,
      });
    }
  } else if (views.length === 1) {
    view = views[0];
  } else {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Project "${project.title}" has several Kanban views; choose one with --view. Kanban views: ${views.map((v) => `${v.id}=${v.title}`).join(", ")}.`,
    });
  }
  if (view === undefined) {
    throw new BoardError({ code: "CONFIG_INVALID", message: "No Kanban view selected." });
  }

  const binding = await loadVikunjaBinding(http, project, view, me.username, options.mappings ?? {}, options.exactMappings === true);
  options.verifyPlan?.(binding, previous);
  const { buckets, stageMapping } = binding;
  const mappedIds = new Set(Object.values(stageMapping));
  const bucketTitles: Record<string, string> = {};
  for (const [stage, id] of Object.entries(stageMapping)) {
    bucketTitles[stage] = buckets.find((b) => String(b.id) === id)?.title ?? id;
  }

  const projectKey = options.projectKey ?? suggestVikunjaKey(project);
  if (!PROJECT_KEY_RE.test(projectKey)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid project key "${projectKey}". Use letters and digits, starting with a letter.`,
    });
  }

  const credentialRef = `vikunja-${randomUUID()}`;
  const now = new Date().toISOString();
  const profile: ConnectionProfile = {
    name: profileName,
    provider: "vikunja",
    mode: "connect",
    access,
    identity: me.username,
    projectKey,
    stageMapping,
    baseUrl,
    ...consent,
    credentialRef,
    remoteProjectId: project.id,
    remoteViewId: view.id,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
  await ensurePrivateDir(paths.configDir);
  await ensurePrivateDir(paths.stateDir);
  await ensurePrivateFile(paths.auditLogFile);
  await saveCredential(paths.credentialsDir, credentialRef, token);
  try {
    await activateProfile(paths.configFile, profile, previous, options.expectedActiveProfile);
  } catch (error) {
    if (options.verifyPlan !== undefined) {
      await withFileLock(paths.configFile, async () => {
        const current = await loadBoardConfig(paths.configFile);
        if (!Object.values(current?.profiles ?? {}).some((saved) => saved.credentialRef === credentialRef)) {
          await unlink(credentialFile(paths.credentialsDir, credentialRef));
        }
      }).catch(() => {
        throw new BoardError({
          code: "CONFIG_INVALID",
          message: "Activation failed and Board could not confirm safe cleanup of the staged token. Review the profile before retrying.",
          cause: error,
        });
      });
    }
    throw error;
  }
  const warning = await removeReplacedToken(paths, previous?.credentialRef);

  return {
    ...(warning === undefined ? {} : { warnings: [warning] }),
    preview: false,
    provider: "vikunja",
    profileName,
    baseUrl,
    ...unencrypted,
    projectId: project.id,
    projectTitle: project.title,
    projectKey,
    viewId: view.id,
    viewTitle: view.title,
    identity: me.username,
    access,
    stageMapping,
    bucketTitles,
    unmappedStages: CANONICAL_STAGES.filter((s) => stageMapping[s] === undefined),
    unmappedBuckets: buckets.filter((b) => !mappedIds.has(String(b.id))).map((b) => b.title),
    configFile: paths.configFile,
    backupGuide: `${BACKUP_GUIDE_DOC_PATH}#vikunja`,
    backupNote: VIKUNJA_BACKUP_NOTE,
    ownershipBoundary: getOwnershipBoundaryText("vikunja", me.username),
    boardUrl: `${baseUrl}/projects/${project.id}/${view.id}`,
  };
}

/**
 * Delete the token file a reconnected profile used before, unless a saved profile still
 * refers to it. The activation stands when this fails.
 */
async function removeReplacedToken(paths: BoardPaths, ref: string | undefined): Promise<string | undefined> {
  if (ref === undefined) return undefined;
  try {
    await withFileLock(paths.configFile, async () => {
      const current = await loadBoardConfig(paths.configFile);
      if (current === null || Object.values(current.profiles).some((saved) => saved.credentialRef?.toLowerCase() === ref.toLowerCase())) return;
      await unlink(credentialFile(paths.credentialsDir, ref));
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return `The replaced token file in ${paths.credentialsDir} could not be removed: ${getErrorMessage(error)}`;
  }
  return undefined;
}

export function formatVikunjaConnectHuman(result: VikunjaConnectPreview | VikunjaConnectResult): string {
  if (result.preview) {
    return [
      "FaberSEP Board — Vikunja Connection Preview (nothing is sent or written)",
      "",
      `Server:        ${result.baseUrl}${result.unencrypted === undefined ? "" : " (not encrypted)"}`,
      `Project:       ${result.project}`,
      `Profile:       ${result.profileName}`,
      `Access:        ${result.access}`,
      `Config file:   ${result.configFile}`,
      `Credentials:   ${result.credentialsDir} (user-only)`,
      `Backup guide:  ${result.backupGuide}`,
      "",
      "Planned actions:",
      ...result.actions.map((a) => `  - ${a}`),
    ].join("\n");
  }
  const lines = [
    "FaberSEP Board — Vikunja Connected (no server resources were created or changed)",
    "",
    `Server:        ${result.baseUrl}${result.unencrypted === undefined ? "" : " (not encrypted)"}`,
    `Account:       ${result.identity}`,
    `Project:       ${result.projectTitle} (id ${result.projectId}, key ${result.projectKey})`,
    `Kanban view:   ${result.viewTitle} (id ${result.viewId})`,
    `Profile:       ${result.profileName} (active)`,
    `Access:        ${result.access}`,
    `Open board:    ${result.boardUrl}`,
    "",
    "Stage mapping:",
    ...CANONICAL_STAGES.map((s) =>
      result.stageMapping[s] !== undefined
        ? `  ${s.padEnd(16)} → ${result.bucketTitles[s] ?? ""} (bucket ${result.stageMapping[s] ?? ""})`
        : `  ${s.padEnd(16)} → (unmapped)`,
    ),
  ];
  if (result.unmappedBuckets.length > 0) {
    lines.push(`Unmapped buckets (shown as unmapped on reads): ${result.unmappedBuckets.join(", ")}`);
  }
  lines.push(
    "",
    `Ownership:     ${result.ownershipBoundary}`,
    `Backup:        ${result.backupNote}`,
    `Backup guide:  ${result.backupGuide}`,
    ...(result.warnings ?? []).map((warning) => `Warning:       ${warning}`),
  );
  return lines.join("\n");
}
