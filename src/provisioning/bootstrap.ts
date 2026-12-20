import { buildStageMapping } from "../commands/connect-vikunja.js";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import type { StageMapping } from "../domain/types.js";
import { VikunjaHttp } from "../providers/vikunja/http.js";

/**
 * Method-independent Vikunja bootstrap for managed installs (FR-12 Both methods).
 * Every step is idempotent so an interrupted setup resumes without duplicates (AC-101).
 */

const REQUEST_TIMEOUT_MS = 15_000;
export const STARTER_PROJECT_IDENTIFIER = "BRD";
const STARTER_PROJECT_TITLE = "Board";
const EXTRA_BUCKETS = ["Ready", "Review", "Waiting", "Cancelled"] as const;

/** Least privilege for Board's day-to-day token: no destructive deletes (bootstrap qualification). */
export const BOARD_WRITE_TOKEN_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  other: ["user", "users"],
  projects: ["read_all", "read_one", "update", "projectusers", "views_buckets", "views_buckets_tasks", "views_buckets_tasks_update"],
  projects_views: ["read_all", "read_one"],
  projects_views_tasks: ["read_all"],
  tasks: ["create", "read", "read_all", "read_one", "update", "position"],
  tasks_assignees: ["create", "delete", "read_all"],
  tasks_comments: ["create", "read_all", "read_one"],
  labels: ["create", "read_all", "read_one"],
  tasks_labels: ["create", "delete", "read_all"],
  tasks_relations: ["create", "delete"],
};

async function request(baseUrl: string, method: string, urlPath: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${baseUrl}/api/v1${urlPath}`, {
    method,
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/** Poll `/info` until the expected release answers or the setup timeout passes. */
export async function waitForReady(baseUrl: string, expectedVersion: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = "no response";
  while (Date.now() < deadline) {
    try {
      const info = await request(baseUrl, "GET", "/info");
      const version = (info.json as { version?: unknown } | null)?.version;
      if (info.status === 200 && version === expectedVersion) return;
      last = info.status === 200 ? `unexpected version ${String(version)}` : `HTTP ${info.status}`;
      if (info.status === 200) break;
    } catch (err: unknown) {
      last = getErrorMessage(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new BoardError({
    code: "PROVIDER_ERROR",
    message: `The managed Vikunja did not become ready as ${expectedVersion} within ${Math.round(timeoutMs / 1000)} s (${last}).`,
  });
}

/** Public sign-up must be off from first startup (AC-111). */
export async function assertRegistrationDisabled(baseUrl: string): Promise<void> {
  const res = await request(baseUrl, "POST", "/register", {
    username: "board-registration-probe",
    email: "probe@localhost.invalid",
    password: "Registration-Probe-1!",
  });
  if (res.status !== 404 && res.status !== 403) {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: `Public registration is not disabled on the managed Vikunja (HTTP ${res.status}). The connection was not activated.`,
    });
  }
}

export interface BootstrapResult {
  readonly projectId: number;
  readonly viewId: number;
  readonly stageMapping: StageMapping;
  readonly username: string;
  readonly projectKey: string;
}

interface VProject {
  readonly id: number;
  readonly identifier: string;
}

interface VView {
  readonly id: number;
  readonly view_kind: string;
  readonly done_bucket_id: number;
}

export async function loginForBootstrap(baseUrl: string, username: string, password: string): Promise<string> {
  const res = await request(baseUrl, "POST", "/login", { username, password, long_token: false });
  const token = (res.json as { token?: unknown } | null)?.token;
  if (res.status !== 200 || typeof token !== "string") {
    throw new BoardError({ code: "ACCESS_DENIED", message: `First private login failed (HTTP ${res.status}).` });
  }
  return token;
}

/** Create (or reuse) the starter project, its Kanban view buckets and the stage mapping. */
export async function bootstrapStarterProject(baseUrl: string, jwt: string, username: string): Promise<BootstrapResult> {
  const http = new VikunjaHttp({ baseUrl, token: jwt });
  const existing = ((await http.get<VProject[] | null>(`/projects?s=${STARTER_PROJECT_IDENTIFIER}&per_page=50`)).data ?? []).filter(
    (p) => p.identifier === STARTER_PROJECT_IDENTIFIER,
  );
  if (existing.length > 1) {
    throw new BoardError({ code: "CONFLICT", message: `Several "${STARTER_PROJECT_IDENTIFIER}" projects exist; Board will not choose one.` });
  }
  const project =
    existing[0] ??
    (await http.write<VProject>("PUT", "/projects", { title: STARTER_PROJECT_TITLE, identifier: STARTER_PROJECT_IDENTIFIER }));

  const views = ((await http.get<VView[] | null>(`/projects/${project.id}/views`)).data ?? []).filter((v) => v.view_kind === "kanban");
  const view = views[0];
  if (view === undefined || views.length > 1) {
    throw new BoardError({
      code: "CONFLICT",
      message: `The starter project has ${views.length} Kanban views; expected exactly one.`,
    });
  }
  const bucketPath = `/projects/${project.id}/views/${view.id}/buckets`;
  let buckets = (await http.get<{ id: number; title: string }[] | null>(bucketPath)).data ?? [];
  for (const title of EXTRA_BUCKETS) {
    if (!buckets.some((b) => b.title === title)) {
      await http.write("PUT", bucketPath, { title });
    }
  }
  buckets = (await http.get<{ id: number; title: string }[] | null>(bucketPath)).data ?? [];
  const stageMapping = buildStageMapping(buckets, view.done_bucket_id, {});
  for (const stage of ["backlog", "in_progress", "done", "cancelled"] as const) {
    if (stageMapping[stage] === undefined) {
      throw new BoardError({ code: "CONFLICT", message: `The starter board has no bucket for ${stage}.` });
    }
  }
  return { projectId: project.id, viewId: view.id, stageMapping, username, projectKey: STARTER_PROJECT_IDENTIFIER };
}

/** Mint Board's scoped token; the login JWT is never stored. */
export async function createScopedToken(baseUrl: string, jwt: string, title: string): Promise<string> {
  const http = new VikunjaHttp({ baseUrl, token: jwt });
  const expires = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
  const created = await http.write<{ token?: unknown }>("PUT", "/tokens", {
    title,
    permissions: BOARD_WRITE_TOKEN_PERMISSIONS,
    expires_at: expires,
  });
  if (typeof created.token !== "string") {
    throw new BoardError({ code: "PROVIDER_ERROR", message: "Vikunja did not return a scoped token." });
  }
  return created.token;
}
