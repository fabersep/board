import { isDeepStrictEqual } from "node:util";
import { loadCredential } from "../config/credentials.js";
import { resolveBoardPaths } from "../config/paths.js";
import { loadBoardConfig } from "../config/store.js";
import { BoardError, getErrorMessage, isBoardError } from "../domain/errors.js";
import type { AccessMode, ConnectionProfile } from "../domain/types.js";
import { clientName, type McpClientKind } from "../mcp/clients.js";
import { GitHubHttp } from "../providers/github/http.js";
import { parseRepository } from "../providers/github/repository.js";
import {
  formatGitHubConnectHuman, GITHUB_ACCESS_NOTE, loadGitHubBinding, runGitHubConnectCommand, suggestGitHubKey, type GitHubBinding,
} from "./connect-github.js";
import { PROJECT_KEY_RE } from "./connect-vikunja.js";
import {
  changedPlan, confirm, confirmLeave, connectionFailure, finish, selectClients, selectPins, selectProfile, UNSAVED, type GuidedOptions, type Row,
} from "./guide-shared.js";
import { BACK, print, printDetail, printHeading, printRow, SetupCancelled, type Prompts } from "./prompts.js";

/** Guided setup and update of a GitHub connection (feature 07, FR-01). */

export type SavedGitHubConnection = ConnectionProfile & { readonly provider: "github"; readonly repository: string };

interface Connection {
  readonly token: string;
  readonly binding: GitHubBinding;
}

export async function savedGitHubConnections(): Promise<readonly SavedGitHubConnection[]> {
  const config = await loadBoardConfig(resolveBoardPaths().configFile);
  return Object.values(config?.profiles ?? {}).filter(
    (profile): profile is SavedGitHubConnection => profile.provider === "github" && profile.repository !== undefined,
  );
}

async function askRepository(prompts: Prompts): Promise<string | undefined> {
  while (true) {
    const answer = await prompts.askOrBack("Private GitHub repository (owner/name)");
    if (answer === undefined) return undefined;
    try {
      return parseRepository(answer);
    } catch (error) {
      print(getErrorMessage(error));
    }
  }
}

function explainToken(repository: string): void {
  printDetail([
    "  Create a fine-grained token on GitHub under your profile picture > Settings > Developer settings >",
    "  Personal access tokens > Fine-grained tokens:",
    "  https://github.com/settings/personal-access-tokens/new",
    `  Repository access: "Only select repositories", then only ${repository}.`,
    '  Permissions: only Issues, as "Read-only", or "Read and write" to let agents change cards.',
  ].join("\n"));
}

/** Read the repository with a token; a failure is printed, and "rejected" means another token may help. */
async function connect(prompts: Prompts, repository: string, token: string): Promise<Connection | "rejected" | undefined> {
  try {
    return { token, binding: await loadGitHubBinding(new GitHubHttp({ token, signal: prompts.signal }), repository) };
  } catch (error) {
    if (prompts.signal.aborted) throw new SetupCancelled();
    if (!isBoardError(error)) throw connectionFailure(error, token);
    print(connectionFailure(error, token).message);
    return error.code === "ACCESS_DENIED" ? "rejected" : undefined;
  }
}

/** Ask for a token until GitHub accepts one; undefined when the user went back or the repository cannot be used. */
async function askToken(prompts: Prompts, repository: string): Promise<Connection | undefined> {
  explainToken(repository);
  while (true) {
    const token = await prompts.askOrBack("GitHub token", { secret: true });
    if (token === undefined) return undefined;
    if (token === "") {
      print("A GitHub token is required.");
      continue;
    }
    const connection = await connect(prompts, repository, token);
    if (connection !== "rejected") return connection;
  }
}

async function askKey(prompts: Prompts, suggested: string): Promise<string> {
  while (true) {
    const key = await prompts.ask("Project key", suggested);
    if (PROJECT_KEY_RE.test(key)) return key;
    print("Use 1–16 letters and digits, starting with a letter.");
  }
}

function labelRows(binding: GitHubBinding, access: AccessMode): readonly Row[] {
  if (binding.missingLabels.length === 0) return [["Labels", "all present"]];
  const list = binding.missingLabels.join(", ");
  return [access === "write" ? ["Labels to create", list] : ["Missing labels", list, "needed only for write access; nothing is created"]];
}

/** Undefined means the user went back to the first screen. */
export async function setupGitHub(prompts: Prompts, options: GuidedOptions): Promise<number | undefined> {
  let connection: Connection | undefined;
  while (connection === undefined) {
    const repository = await askRepository(prompts);
    if (repository === undefined) return undefined;
    connection = await askToken(prompts, repository);
  }
  const { binding } = connection;
  const profile = await selectProfile(prompts, "connect", options, "github");
  const same = profile.previous?.remoteProjectId === binding.repositoryId;
  const key = await askKey(prompts, same ? profile.previous!.projectKey : suggestGitHubKey(binding.repository));
  const clients = await selectClients(prompts, options.clients);
  const pins = await selectPins(prompts, clients, profile.access);
  const locations = resolveBoardPaths();
  const { previous } = profile;
  await confirm(prompts, profile, clients, pins, "GitHub Connection Plan", [
    ["Repository", `${binding.repository} as ${key}`, "private"],
    ["Who can read", GITHUB_ACCESS_NOTE],
    ["Account", binding.identity, "owns the cards in progress"],
    ["Profile", `${profile.name}, ${profile.access} access`],
    ...labelRows(binding, profile.access),
    ["Config", "", locations.configFile],
    ["Credentials", "", `${locations.credentialsDir} (user-only)`],
    ["Data", "", "cards stay on GitHub, under its terms (https://docs.github.com/site-policy)"],
    ...(previous === undefined ? [] : changesOf(previous, { binding, key, access: profile.access, replaced: true }).map((change): Row => ["", change])),
  ]);
  return apply(profile.name, profile.access, key, connection, clients, pins, previous);
}

async function apply(
  profileName: string, access: AccessMode, key: string, { token, binding }: Connection,
  clients: readonly McpClientKind[], pins: Awaited<ReturnType<typeof selectPins>>, previous: ConnectionProfile | undefined, active?: string,
): Promise<number> {
  const result = await runGitHubConnectCommand({
    repository: binding.repository, readToken: async () => token, profileName, projectKey: key, access, createLabels: true,
    ...(active === undefined ? {} : { expectedActiveProfile: active }),
    verifyPlan(current, saved) {
      if (!isDeepStrictEqual(current, binding) || !isDeepStrictEqual(saved, previous)) changedPlan();
    },
  }).catch((error: unknown) => { throw connectionFailure(error, token); });
  print(formatGitHubConnectHuman(result));
  return finish(profileName, access, clients, pins);
}

// ---------------------------------------------------------------- update

interface Draft {
  connection: Connection;
  /** The token is a new one instead of the saved one. */
  replaced: boolean;
  key: string;
  access: AccessMode;
  clients: readonly McpClientKind[];
}

/** Old and new values of everything the update would change. */
function changesOf(
  saved: ConnectionProfile, next: { readonly binding: GitHubBinding; readonly key: string; readonly access: AccessMode; readonly replaced: boolean },
): readonly string[] {
  const changes: string[] = [];
  const compare = (label: string, before: string, after: string): void => {
    if (before !== after) changes.push(`  ${label}: ${before} → ${after}`);
  };
  compare("Repository", saved.repository ?? "", next.binding.repository);
  if (saved.repository === next.binding.repository) compare("Repository ID", String(saved.remoteProjectId), String(next.binding.repositoryId));
  if (next.replaced) changes.push("  Token: replaced");
  compare("Account", saved.identity, next.binding.identity);
  compare("Access", saved.access, next.access);
  compare("Project key", saved.projectKey, next.key);
  return changes;
}

function draftChanges(saved: SavedGitHubConnection, active: string, draft: Draft): readonly string[] {
  const { binding } = draft.connection;
  return [
    ...changesOf(saved, { ...draft, binding }),
    ...(draft.access === "write" && binding.missingLabels.length > 0 ? [`  Labels to create: ${binding.missingLabels.join(", ")}`] : []),
    ...(active === saved.name ? [] : [`  Active board: ${active} → ${saved.name}`]),
  ];
}

/** What leaving would lose; repairing labels and switching boards are not edits of the user. */
function unapplied(saved: SavedGitHubConnection, draft: Draft): readonly string[] {
  return [
    ...changesOf(saved, { ...draft, binding: draft.connection.binding }),
    ...(draft.clients.length === 0 ? [] : [`  MCP clients: ${draft.clients.map((client) => clientName(client)).join(", ")}`]),
  ];
}

/** Open the saved connection, asking only for what no longer works. */
async function openSaved(prompts: Prompts, saved: SavedGitHubConnection, options: GuidedOptions): Promise<Draft | undefined> {
  const draft = (connection: Connection, replaced: boolean): Draft => ({
    connection, replaced, access: options.access ?? saved.access, clients: options.clients ?? [],
    key: connection.binding.repositoryId === saved.remoteProjectId ? saved.projectKey : suggestGitHubKey(connection.binding.repository),
  });
  try {
    const token = await loadCredential(resolveBoardPaths().credentialsDir, saved.credentialRef ?? "");
    print("Using the saved token.");
    const connection = await connect(prompts, saved.repository, token);
    if (connection !== undefined && connection !== "rejected") return draft(connection, false);
  } catch (error) {
    if (!(error instanceof BoardError) || error instanceof SetupCancelled) throw error;
    print(error.message);
  }
  print("The saved connection cannot be used as it is. Enter the repository and a token again.");
  while (true) {
    const repository = await askRepository(prompts);
    if (repository === undefined) return undefined;
    const connection = await askToken(prompts, repository);
    if (connection !== undefined) return draft(connection, true);
  }
}

type Change = "review" | "repository" | "token" | "access" | "key" | "clients" | undefined;

async function changeDraft(prompts: Prompts, saved: SavedGitHubConnection, draft: Draft, choice: Change): Promise<void> {
  const { token, binding } = draft.connection;
  if (choice === "access") {
    draft.access = await prompts.select<AccessMode>("Access", [
      { value: "read", name: "Read", detail: "agents can only read cards" },
      { value: "write", name: "Read and write", detail: "agents can add and change cards" },
    ], draft.access);
  } else if (choice === "key") {
    draft.key = await askKey(prompts, draft.key);
  } else if (choice === "clients") {
    draft.clients = await selectClients(prompts, undefined);
  } else if (choice === "token") {
    const connection = await askToken(prompts, binding.repository);
    if (connection !== undefined) Object.assign(draft, { connection, replaced: true });
  } else if (choice === "repository") {
    const repository = await askRepository(prompts);
    if (repository === undefined || repository.toLowerCase() === binding.repository.toLowerCase()) return;
    // The current token may already cover the other repository; if not, ask for one that does.
    const reused = await connect(prompts, repository, token);
    const connection = reused === undefined || reused === "rejected" ? await askToken(prompts, repository) : reused;
    if (connection === undefined) return;
    const same = connection.binding.repositoryId === saved.remoteProjectId;
    Object.assign(draft, {
      connection, replaced: draft.replaced || connection !== reused, key: same ? saved.projectKey : suggestGitHubKey(connection.binding.repository),
    });
  }
}

/** Edit until the user wants to review (true) or leaves (false). */
async function editDraft(prompts: Prompts, saved: SavedGitHubConnection, active: string, draft: Draft): Promise<boolean> {
  let last: Change = "review";
  while (true) {
    const { binding } = draft.connection;
    printHeading(`Saved connection "${saved.name}"`);
    const rows: readonly Row[] = [
      ["Repository", binding.repository, "private"],
      ["Token", draft.replaced ? "new" : "saved"],
      ["Account", binding.identity],
      ["Access", draft.access === "write" ? "read and write" : "read"],
      ["Project key", draft.key],
      ...labelRows(binding, draft.access),
    ];
    for (const row of rows) printRow(...row);
    let choice: Change = await prompts.select<Change>("What do you want to change?", [
      { value: "review", name: "Review and apply" },
      { value: "repository", name: "Repository" },
      { value: "token", name: "Token" },
      { value: "access", name: "Access" },
      { value: "key", name: "Project key" },
      { value: "clients", name: "MCP clients", detail: draft.clients.length === 0 ? "unchanged" : draft.clients.map((client) => clientName(client)).join(", ") },
      BACK,
    ], last);
    last = "review";
    if (choice === undefined) {
      const pending = unapplied(saved, draft);
      if (pending.length === 0) return false;
      const answer = await confirmLeave(prompts, pending);
      if (answer === "discard") return false;
      if (answer === "edit") continue;
      choice = "review";
    }
    if (choice !== "review") {
      await changeDraft(prompts, saved, draft, choice);
      continue;
    }
    if (draftChanges(saved, active, draft).length > 0 || draft.clients.length > 0) return true;
    print("Nothing to apply: the saved connection is unchanged.");
  }
}

/** Change a saved connection without entering it again; undefined means the user went back. */
export async function offerGitHubUpdate(
  prompts: Prompts, saved: SavedGitHubConnection, active: string, options: GuidedOptions,
): Promise<number | undefined> {
  const draft = await openSaved(prompts, saved, options);
  if (draft === undefined) return undefined;
  try {
    if (!(await editDraft(prompts, saved, active, draft))) return undefined;
    const changes = draftChanges(saved, active, draft);
    const pins = await selectPins(prompts, draft.clients, draft.access);
    await confirm(prompts, { name: saved.name, access: draft.access, previous: saved, managed: null }, draft.clients, pins, "Review changes", [
      ...(changes.length === 0 ? [["Connection", "unchanged"] as const] : changes.map((change): Row => ["", change])),
    ]);
    if (changes.length > 0) return await apply(saved.name, draft.access, draft.key, draft.connection, draft.clients, pins, saved, active);
    // Registering clients alone leaves the saved connection and its running sessions untouched.
    const current = await loadBoardConfig(resolveBoardPaths().configFile);
    if (current?.activeProfile !== active || !isDeepStrictEqual(current.profiles[saved.name], saved)) changedPlan();
    return await finish(saved.name, saved.access, draft.clients, pins);
  } catch (error) {
    // Only an interrupted screen says so; a failed apply keeps its own message.
    if (error instanceof SetupCancelled && error.message === "" && unapplied(saved, draft).length > 0) throw new SetupCancelled(UNSAVED);
    throw error;
  }
}
