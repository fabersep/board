import { randomUUID } from "node:crypto";
import { assertCredentialStorageSupported } from "../config/credentials.js";
import { resolveBoardPaths, type PathResolverOptions } from "../config/paths.js";
import { loadBoardConfig } from "../config/store.js";
import { BoardError, getErrorMessage, isBoardError } from "../domain/errors.js";
import type { AccessMode, ConnectionProfile } from "../domain/types.js";
import { getOwnershipBoundaryText } from "../domain/validation.js";
import { GitHubHttp } from "../providers/github/http.js";
import { GITHUB_STAGE_MAPPING } from "../providers/github/labels.js";
import { isPrivate, missingLabels, parseRepository, readRepository } from "../providers/github/repository.js";
import { BACKUP_GUIDE_URL } from "../providers/registry.js";
import { assertUnmanagedProfileName } from "../provisioning/state.js";
import { activateConnection } from "./activate-connection.js";
import { PROJECT_KEY_RE } from "./connect-vikunja.js";

/**
 * Connect one existing private GitHub repository (feature 07, FR-01, FR-02 and FR-04).
 *
 * The only change on GitHub is creating missing Board labels, for write access and after
 * confirmation. No repository or issue is created.
 */

export const GITHUB_ACCESS_NOTE = "Everyone with access to the repository can read the cards.";
const LABEL_COLOR = "ededed";

/** What setup learned about the repository and the token. */
export interface GitHubBinding {
  readonly repository: string;
  readonly repositoryId: number;
  readonly identity: string;
  readonly missingLabels: readonly string[];
}

export interface GitHubConnectOptions {
  readonly repository: string;
  readonly readToken: () => Promise<string>;
  readonly profileName?: string;
  readonly projectKey?: string;
  readonly access?: AccessMode;
  readonly preview?: boolean;
  /** The user confirmed creating the missing labels. */
  readonly createLabels?: boolean;
  readonly expectedActiveProfile?: string;
  readonly pathOptions?: PathResolverOptions;
  readonly timeoutMs?: number;
  readonly verifyPlan?: (binding: GitHubBinding, previous: ConnectionProfile | undefined) => void;
}

export interface GitHubConnectResult {
  readonly preview: boolean;
  readonly provider: "github";
  readonly profileName: string;
  readonly repository: string;
  readonly repositoryId: number;
  readonly projectKey: string;
  readonly identity: string;
  readonly access: AccessMode;
  readonly createdLabels: readonly string[];
  readonly missingLabels: readonly string[];
  readonly boardUrl: string;
  readonly configFile: string;
  readonly backupGuide: string;
  readonly ownershipBoundary: string;
  readonly accessNote: string;
  readonly warnings?: readonly string[];
}

/** A valid key made from the repository name, for example MYBOARD for my-board. */
export function suggestGitHubKey(repository: string): string {
  const key = (repository.split("/")[1] ?? "").replace(/[^A-Za-z0-9]/g, "").replace(/^\d+/, "").toUpperCase().slice(0, 16);
  return PROJECT_KEY_RE.test(key) ? key : "GH";
}

/** Read the account and the repository, and refuse one that cannot hold a personal board. */
export async function loadGitHubBinding(http: GitHubHttp, name: string): Promise<GitHubBinding> {
  const { login } = await http.get<{ login: string }>("/user");
  const repository = await readRepository(http, name);
  if (!isPrivate(repository)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `${repository.full_name} is not a private repository. Cards and agent notes can hold personal information, so Board only connects private ones.`,
    });
  }
  if (!repository.has_issues) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Issues are turned off in ${repository.full_name}. Turn them on under Settings > General > Features > Issues, then try again.`,
    });
  }
  return {
    repository: repository.full_name,
    repositoryId: repository.id,
    identity: login,
    missingLabels: await missingLabels(http, repository.full_name),
  };
}

async function createLabels(http: GitHubHttp, { repository, missingLabels: missing }: GitHubBinding): Promise<void> {
  const created: string[] = [];
  for (const name of missing) {
    try {
      await http.write("POST", `/repos/${repository}/labels`, { name, color: LABEL_COLOR });
      created.push(name);
    } catch (err: unknown) {
      throw new BoardError({
        code: isBoardError(err) ? err.code : "PROVIDER_ERROR",
        message: `Could not create the label "${name}": ${getErrorMessage(err)} Created so far: ${created.join(", ") || "none"}. The connection was not activated. Repeat the setup to continue; labels that exist are reused.`,
        cause: err,
      });
    }
  }
}

export async function runGitHubConnectCommand(options: GitHubConnectOptions): Promise<GitHubConnectResult> {
  const name = parseRepository(options.repository);
  const paths = resolveBoardPaths(options.pathOptions);
  const profileName = options.profileName ?? "github";
  await assertUnmanagedProfileName(paths.stateDir, profileName);
  const access = options.access ?? "read";
  const projectKey = options.projectKey ?? suggestGitHubKey(name);
  if (!PROJECT_KEY_RE.test(projectKey)) {
    throw new BoardError({ code: "INVALID_ARGUMENT", message: `Invalid project key "${projectKey}". Use letters and digits, starting with a letter.` });
  }
  const previous = (await loadBoardConfig(paths.configFile))?.profiles[profileName];
  if (previous !== undefined && previous.provider !== "github") {
    throw new BoardError({ code: "CONFLICT", message: `Profile "${profileName}" belongs to another setup. Choose a different --profile for this connection.` });
  }
  if (options.preview !== true) assertCredentialStorageSupported();
  const token = (await options.readToken()).trim();
  if (token.length === 0) throw new BoardError({ code: "INVALID_ARGUMENT", message: "A GitHub token is required." });

  const http = new GitHubHttp({ token, ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}) });
  const binding = await loadGitHubBinding(http, name);
  options.verifyPlan?.(binding, previous);
  const missing = binding.missingLabels;
  const result = {
    provider: "github" as const,
    profileName,
    repository: binding.repository,
    repositoryId: binding.repositoryId,
    projectKey,
    identity: binding.identity,
    access,
    boardUrl: `https://github.com/${binding.repository}/issues`,
    configFile: paths.configFile,
    backupGuide: `${BACKUP_GUIDE_URL}#github-issues`,
    ownershipBoundary: getOwnershipBoundaryText("github", binding.identity),
    accessNote: GITHUB_ACCESS_NOTE,
  };
  if (options.preview === true) return { ...result, preview: true, createdLabels: [], missingLabels: missing };

  const create = access === "write" && missing.length > 0;
  if (create && options.createLabels !== true) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Write access needs these labels in ${binding.repository}: ${missing.join(", ")}. Add --yes to let Board create them. Nothing was changed.`,
    });
  }
  if (create) await createLabels(http, binding);

  const now = new Date().toISOString();
  const credentialRef = `github-${randomUUID()}`;
  const warning = await activateConnection({
    paths,
    previous,
    credentialRef,
    token,
    cleanupOnFailure: true,
    ...(options.expectedActiveProfile !== undefined ? { expectedActiveProfile: options.expectedActiveProfile } : {}),
    profile: {
      name: profileName,
      provider: "github",
      mode: "connect",
      access,
      identity: binding.identity,
      projectKey,
      stageMapping: GITHUB_STAGE_MAPPING,
      credentialRef,
      repository: binding.repository,
      remoteProjectId: binding.repositoryId,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    },
  });
  return {
    ...result,
    preview: false,
    createdLabels: create ? missing : [],
    missingLabels: create ? [] : missing,
    ...(warning === undefined ? {} : { warnings: [warning] }),
  };
}

export function formatGitHubConnectHuman(result: GitHubConnectResult): string {
  const missing = result.missingLabels.length === 0
    ? []
    : [`Missing labels: ${result.missingLabels.join(", ")}${result.access === "write" ? " (setup creates them with --yes)" : " (needed for write access)"}`];
  return [
    result.preview ? "FaberSEP Board — GitHub Connection Preview (nothing is written)" : "FaberSEP Board — GitHub Connected",
    "",
    `Repository:    ${result.repository} (private)`,
    `Account:       ${result.identity}`,
    `Project key:   ${result.projectKey}`,
    `Profile:       ${result.profileName}${result.preview ? "" : " (active)"}`,
    `Access:        ${result.access}`,
    `Open board:    ${result.boardUrl}`,
    `Who can read:  ${result.accessNote}`,
    ...(result.createdLabels.length > 0 ? [`Created labels: ${result.createdLabels.join(", ")}`] : []),
    ...missing,
    "",
    `Ownership:     ${result.ownershipBoundary}`,
    `Backup guide:  ${result.backupGuide}`,
    ...(result.warnings ?? []).map((warning) => `Warning:       ${warning}`),
  ].join("\n");
}
