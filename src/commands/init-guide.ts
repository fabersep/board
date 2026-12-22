import * as path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assertCredentialStorageSupported, loadCredential } from "../config/credentials.js";
import { resolveBoardPaths } from "../config/paths.js";
import { DEFAULT_PROFILE_NAME, loadBoardConfig } from "../config/store.js";
import { BoardError, getErrorMessage, isBoardError } from "../domain/errors.js";
import { CANONICAL_STAGES, type AccessMode, type CanonicalStage, type ConnectionProfile, type SetupMode } from "../domain/types.js";
import { MCP_CLIENTS, clientConfigFile, clientName, formatRegistrations, isBoardRegistered, registerMcpClients, type McpClientKind } from "../mcp/clients.js";
import { pinsOn } from "../pins/block.js";
import { DEFAULT_PIN_IDS, PINS } from "../pins/catalog.js";
import { applyPins, openGlobalPins, planGlobalPins, retryCommand, type PinFile, type PinPlan } from "../pins/files.js";
import { STARTER_PROJECT_IDENTIFIER } from "../provisioning/bootstrap.js";
import { getInstallMethods } from "../provisioning/methods.js";
import { DEFAULT_MANAGED_PORT, formatProvisionHuman, runProvisionCommand } from "../provisioning/orchestrator.js";
import { currentPlatform } from "../provisioning/plans.js";
import { isLoopbackPortFree } from "../provisioning/preflight.js";
import { loadManagedRecord } from "../provisioning/state.js";
import type { InstallMode } from "../provisioning/types.js";
import { parseVikunjaAddress, unencryptedNetwork, VikunjaHttp } from "../providers/vikunja/http.js";
import {
  buildStageMapping,
  formatVikunjaConnectHuman,
  listVikunjaProjects,
  loadKanbanViews,
  loadVikunjaBinding,
  PROJECT_KEY_RE,
  runVikunjaConnectCommand,
  suggestVikunjaKey,
  type VikunjaBinding,
} from "./connect-vikunja.js";
import { formatInitHuman, runInitCommand } from "./init.js";
import { formatPinOutcomes } from "./pins.js";
import { BACK, createPrompts, print, printDetail, printHeading, printRow, SetupCancelled, type Choice, type Prompts } from "./prompts.js";

interface GuidedOptions {
  readonly profileName?: string;
  readonly access?: AccessMode;
  readonly clients?: readonly McpClientKind[];
}

type Row = readonly [label: string, value: string, detail?: string];

const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const providerDefaults: Readonly<Record<SetupMode, string>> = {
  embedded: DEFAULT_PROFILE_NAME,
  connect: "vikunja",
  "install-native": "local-vikunja",
  "install-compose": "local-vikunja",
};

function changedPlan(): never {
  throw new BoardError({ code: "CONFLICT", message: "The confirmed setup plan changed. Run faber-board init to review it again." });
}

async function selectProfile(prompts: Prompts, mode: SetupMode, options: GuidedOptions) {
  const locations = resolveBoardPaths();
  const config = await loadBoardConfig(locations.configFile);
  const active = config?.activeProfile;
  let suggested = mode === "embedded" && active && config?.profiles[active]?.mode === mode
    ? active
    : providerDefaults[mode];
  while (true) {
    const name = options.profileName ?? await prompts.ask("Profile name", suggested);
    const valid = PROFILE_NAME.test(name) && !(name in Object.prototype);
    const previous = config?.profiles[name];
    const managed = valid ? await loadManagedRecord(locations.stateDir, name) : null;
    const install = mode === "install-native" || mode === "install-compose";
    const compatible = valid && (previous === undefined || previous.mode === mode)
      && (install ? (managed?.mode === mode || (managed === null && previous === undefined)) : managed === null);
    if (compatible) {
      const access = options.access ?? await prompts.select<AccessMode>("Access", [
        { value: "read", name: "Read", detail: "agents can only read cards" },
        { value: "write", name: "Read and write", detail: "agents can add and change cards" },
      ], previous?.access ?? "read");
      return { name, access, previous, managed };
    }
    const message = valid
      ? `Profile "${name}" belongs to another setup. Choose a different profile.`
      : "Use a profile name of 1–64 letters, digits, dots, underscores or hyphens, starting with a letter or digit.";
    if (options.profileName !== undefined) throw new BoardError({ code: "CONFLICT", message });
    print(message);
    suggested = suggested === providerDefaults[mode] ? `${suggested}-2` : providerDefaults[mode];
  }
}

async function selectClients(prompts: Prompts, explicit: GuidedOptions["clients"]): Promise<readonly McpClientKind[]> {
  return explicit ?? prompts.selectMany("MCP clients to connect", MCP_CLIENTS.map((client) => ({
    value: client, name: clientName(client), detail: clientConfigFile(client),
  })));
}

interface PinChoices {
  readonly plans: readonly PinPlan[];
  /** Tools whose pins could not be read, with the reason. */
  readonly failed: ReadonlyMap<McpClientKind, string>;
}

/** Choose the workflow pins for the chosen tools; nothing is written here (Feature 06, FR-03). */
async function selectPins(prompts: Prompts, clients: readonly McpClientKind[], access: AccessMode): Promise<PinChoices> {
  const failed = new Map<McpClientKind, string>();
  const tools: { client: McpClientKind; source: PinFile; on: ReadonlySet<string> }[] = [];
  for (const client of new Set(clients)) {
    try {
      // A tool that already uses Board keeps its choices. A new one starts from the defaults.
      const known = await isBoardRegistered(client);
      const source = await openGlobalPins(client);
      tools.push({ client, source, on: known ? pinsOn(source.block) : new Set(access === "write" ? DEFAULT_PIN_IDS : []) });
    } catch (error) {
      failed.set(client, getErrorMessage(error));
      print(`${clientName(client)}: its workflow pins stay as they are. ${getErrorMessage(error)}`);
    }
  }
  if (tools.length === 0) return { plans: [], failed };
  printHeading("Workflow pins");
  printDetail("Pins are short rules that tell agents when to move a card. Change them later with faber-board pins.");
  if (access === "read") print("Agents cannot move cards with read access.");
  const marks = await prompts.checklist("Pins to turn on", PINS.map((pin) => {
    const on = tools.filter((tool) => tool.on.has(pin.id));
    const differs = on.length > 0 && on.length < tools.length;
    return {
      value: pin.id, name: pin.id, mark: differs ? "mixed" as const : on.length > 0,
      detail: `${pin.summary}${differs ? ` (now on only in ${on.map((tool) => clientName(tool.client)).join(", ")})` : ""}`,
    };
  }));
  const plans = tools.map(({ source, on }) => {
    const next = new Set(on);
    for (const [id, mark] of marks) {
      if (mark === true) next.add(id);
      else if (mark === false) next.delete(id);
    }
    return planGlobalPins(source, next);
  });
  return { plans, failed };
}

function pinRow({ source, on, changed }: PinPlan): Row {
  const name = source.client === null ? "" : clientName(source.client);
  return ["Workflow pins", `${name}: ${on.join(", ") || "none"}`, changed ? source.file : "no change"];
}

async function confirm(
  prompts: Prompts,
  profile: Awaited<ReturnType<typeof selectProfile>>,
  clients: readonly McpClientKind[],
  pins: PinChoices,
  title: string,
  rows: readonly Row[],
): Promise<void> {
  printHeading(title);
  for (const row of rows) printRow(...row);
  if (profile.previous !== undefined) {
    const previous = profile.previous;
    print(`Existing profile "${profile.name}" will be reused or updated. Current project: ${previous.projectKey}${previous.remoteProjectId === undefined ? "" : ` (#${previous.remoteProjectId}, view #${previous.remoteViewId}, ${previous.baseUrl})`}. Access: ${previous.access} → ${profile.access}.`);
  }
  if (clients.length === 0) printRow("MCP clients", "none selected");
  for (const client of new Set(clients)) {
    const options = { clients: [client], profileName: profile.name, access: profile.access, preview: true };
    try {
      printRow("MCP client", clientName(client), formatRegistrations(await registerMcpClients(options)).join(" ").replace(`${client}: `, ""));
    } catch (error) {
      print(`${client}: cannot plan registration for ${clientConfigFile(client)}. ${getErrorMessage(error)}`);
    }
  }
  for (const plan of pins.plans) printRow(...pinRow(plan));
  const apply = await prompts.select("Apply this setup?", [
    { value: false, name: "Cancel", detail: "nothing is changed" },
    { value: true, name: "Apply this setup" },
  ]);
  if (!apply) throw new SetupCancelled();
  prompts.close();
}

async function finish(profileName: string, access: AccessMode, clients: readonly McpClientKind[], pins: PinChoices): Promise<number> {
  let failed = false;
  const unregistered = new Set<McpClientKind>();
  for (const client of new Set(clients)) {
    try {
      print(formatRegistrations(await registerMcpClients({ clients: [client], profileName, access })).join("\n"));
    } catch (error) {
      failed = true;
      unregistered.add(client);
      print(`${client}: registration failed. ${getErrorMessage(error)}`);
      print(`Retry with: faber-board mcp register --client ${client} --profile ${profileName} --access ${access}`);
    }
  }
  for (const plan of pins.plans) {
    // Pins without the tools they talk about would only confuse the agent.
    if (plan.source.client !== null && unregistered.has(plan.source.client)) {
      if (plan.changed) print(`Pins: not written for ${clientName(plan.source.client)}. After registering it, run: ${retryCommand(plan)}`);
      continue;
    }
    const outcome = await applyPins(plan);
    if (outcome.status === "failed") failed = true;
    if (outcome.status !== "unchanged") print(`Pins: ${formatPinOutcomes([outcome]).join("\n")}`);
  }
  for (const [client, reason] of pins.failed) {
    if (unregistered.has(client)) continue;
    failed = true;
    print(`Pins: failed for ${clientName(client)}. ${reason}\nThen choose them with: faber-board pins on <pin...|default> --client ${client}`);
  }
  print("\nNext: faber-board doctor\n      faber-board list\n      faber-board mcp register --help");
  return failed ? 1 : 0;
}

async function setupSqlite(prompts: Prompts, options: GuidedOptions): Promise<number> {
  const profile = await selectProfile(prompts, "embedded", options);
  const clients = await selectClients(prompts, options.clients);
  const pins = await selectPins(prompts, clients, profile.access);
  const args = {
    profileName: profile.name,
    access: profile.access,
    verifyProfile(previous: ConnectionProfile | undefined) {
      if (!isDeepStrictEqual(previous, profile.previous)) changedPlan();
    },
  };
  const plan = await runInitCommand({ ...args, preview: true });
  if (!plan.preview) throw new Error("Expected a SQLite setup preview.");
  await confirm(prompts, profile, clients, pins, "Local SQLite Setup Plan", [
    ["Profile", `${plan.profileName}, ${plan.access} access`],
    ["Project", plan.projectKey, `identity ${plan.identity}`],
    ["Database", plan.databasePath, "this computer only"],
    ["Config", "", plan.configFile],
    ["Audit log", "", plan.auditLogFile],
    ["License", "", "SQLite is public domain (https://www.sqlite.org/copyright.html)"],
  ]);
  print(formatInitHuman(await runInitCommand(args)));
  return finish(profile.name, profile.access, clients, pins);
}

async function discover(prompts: Prompts, http: VikunjaHttp, identity: string): Promise<VikunjaBinding | undefined> {
  let page = 1;
  while (true) {
    const { projects: listed, hasNext } = await listVikunjaProjects(http, page);
    // Vikunja also lists Favorites and saved filters here, with negative IDs.
    const projects = listed.filter((project) => project.id > 0);
    if (projects.length === 0 && page === 1 && !hasNext) {
      const quit = await prompts.select("No accessible Vikunja projects. Ask the operator for access to a project with a Kanban view.", [
        { value: false, name: "Back", detail: "choose another way to use Vikunja", back: true },
        { value: true, name: "Quit setup" },
      ]);
      if (quit) throw new SetupCancelled();
      return undefined;
    }
    const project = await prompts.select<(typeof projects)[number] | "next" | "previous" | undefined>("Project", [
      ...projects.map((entry) => ({ value: entry, name: entry.title, detail: `#${entry.id}` })),
      ...(hasNext ? [{ value: "next" as const, name: "Next page" }] : []),
      ...(page > 1 ? [{ value: "previous" as const, name: "Previous page" }] : []),
      BACK,
    ]);
    if (project === undefined) return undefined;
    if (project === "next") { page += 1; continue; }
    if (project === "previous") { page -= 1; continue; }
    const views = await loadKanbanViews(http, project.id);
    if (views.length === 0) {
      print("This project has no Kanban view. Choose another project or exit with Ctrl-C.");
      continue;
    }
    const view = await prompts.select("Kanban view", [
      ...views.map((entry) => ({ value: entry, name: entry.title, detail: `#${entry.id}` })), BACK,
    ]);
    if (view !== undefined) return loadVikunjaBinding(http, project, view, identity, {});
  }
}

function connectionFailure(error: unknown, token: string): BoardError {
  return new BoardError({
    code: isBoardError(error) ? error.code : "PROVIDER_ERROR",
    message: token === "" ? getErrorMessage(error) : getErrorMessage(error).replaceAll(token, "[REDACTED]"),
  });
}

function bucketLabel(binding: VikunjaBinding, stage: CanonicalStage): string {
  const bucket = binding.buckets.find((entry) => String(entry.id) === binding.stageMapping[stage]);
  return bucket === undefined ? "not mapped" : `${bucket.title} (#${bucket.id})`;
}

function mappingRows(binding: VikunjaBinding): readonly Row[] {
  return CANONICAL_STAGES.map((stage) => {
    const label = bucketLabel(binding, stage);
    return binding.stageMapping[stage] === undefined ? [`  ${stage}`, "", label] : [`  ${stage}`, label];
  });
}

/** Columns without a stage that hold cards, with their card counts (read only). */
async function unmappedColumnRows(http: VikunjaHttp, binding: VikunjaBinding): Promise<readonly Row[]> {
  const mapped = new Set(Object.values(binding.stageMapping));
  if (binding.buckets.every((bucket) => mapped.has(String(bucket.id)))) return [];
  let columns: { id: number; title: string; count?: number; tasks?: unknown[] | null }[];
  try {
    columns = (await http.get<typeof columns | null>(
      `/projects/${binding.project.id}/views/${binding.view.id}/tasks?page=1&per_page=1`,
    )).data ?? [];
  } catch (error) {
    if (!isBoardError(error)) throw error;
    return [["Unmapped columns", "card counts could not be read"]];
  }
  const rows = columns
    .filter((column) => !mapped.has(String(column.id)))
    // Without a reported total, one page cannot tell how many cards a column holds.
    .filter((column) => (column.count ?? column.tasks?.length ?? 0) > 0)
    .map((column): Row => [
      "",
      `${column.title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")}: ${column.count === undefined ? "card count unknown" : `${column.count} cards`}`,
    ]);
  return rows.length === 0 ? [] : [["Unmapped columns", ""], ...rows];
}

/** Nothing the user confirmed may differ when the connection is read again before writing. */
function bindingSnapshot(value: VikunjaBinding) {
  return {
    ...value,
    project: { id: value.project.id, title: value.project.title, identifier: value.project.identifier },
    view: { id: value.view.id, title: value.view.title, done: value.view.done_bucket_id },
    buckets: value.buckets.map(({ id, title }) => ({ id, title })),
  };
}

/** Ask before anything is sent to a remote address without encryption. */
async function acceptRemoteAddress(prompts: Prompts, baseUrl: string): Promise<boolean> {
  return prompts.select(`Warning: ${baseUrl} is a remote address without encryption. Others may read your token. Continue?`, [
    { value: false, name: "No", detail: "enter another address", back: true },
    { value: true, name: "Yes", detail: "continue without encryption; saved for this address only" },
  ]);
}

/** Apply the address rule before any token is requested (FR-03). */
async function askAddress(prompts: Prompts): Promise<string | undefined> {
  while (true) {
    const address = await prompts.askOrBack("Vikunja address");
    if (address === undefined) return undefined;
    let baseUrl: string;
    try {
      baseUrl = parseVikunjaAddress(address);
    } catch (error) {
      print(getErrorMessage(error));
      continue;
    }
    if (baseUrl !== address) printDetail(`  Using ${baseUrl}`);
    const network = unencryptedNetwork(baseUrl);
    if (network === "private") printDetail("  Private network, not encrypted: the token is readable on this network.");
    if (network !== "remote") return baseUrl;
    if (await acceptRemoteAddress(prompts, baseUrl)) return baseUrl;
  }
}

/** Ask for the server and its token; Escape at the token returns to the address. */
async function askServer(prompts: Prompts): Promise<{ baseUrl: string; token: string } | undefined> {
  while (true) {
    const baseUrl = await askAddress(prompts);
    if (baseUrl === undefined) return undefined;
    printDetail([
      "  Create a token in Vikunja under Settings > API Tokens:",
      `  ${baseUrl}/user/settings/api-tokens`,
      '  Tick every "read" entry, "user" under Other, and "views buckets" and "views buckets tasks" under Projects.',
      "  To let agents change cards, add the write permissions listed in the Board README.",
    ].join("\n"));
    while (true) {
      const token = await prompts.askOrBack("API token", { secret: true });
      if (token === undefined) break;
      if (token !== "") return { baseUrl, token };
      print("A Vikunja API token is required.");
    }
  }
}

async function reviewMapping(
  prompts: Prompts, discovered: VikunjaBinding, overrides: Record<string, string>, saved: boolean, exact = false,
): Promise<VikunjaBinding> {
  let last: CanonicalStage | undefined;
  while (true) {
    const binding: VikunjaBinding = {
      ...discovered,
      stageMapping: buildStageMapping(discovered.buckets, discovered.view.done_bucket_id, overrides, exact),
    };
    printHeading(`${last !== undefined ? "Changed" : saved ? "Saved" : "Suggested"} stage mapping`);
    for (const row of mappingRows(binding)) printRow(...row);
    const accepted = await prompts.select("Stage mapping", [
      { value: true, name: "Use this mapping" },
      ...(binding.buckets.length === 0 ? [] : [{ value: false, name: "Change a stage", detail: "pick a stage, then a bucket" }]),
    ]);
    if (accepted) return binding;
    const stage = await prompts.select<CanonicalStage | undefined>("Stage to change", [
      ...CANONICAL_STAGES.map((entry) => ({ value: entry, name: entry, detail: bucketLabel(binding, entry) })), BACK,
    ], last);
    if (stage === undefined) continue;
    const bucket = await prompts.select<string | undefined>(`Bucket for ${stage}`, [
      ...binding.buckets.map((entry) => ({ value: String(entry.id), name: entry.title, detail: `#${entry.id}` })), BACK,
    ], binding.stageMapping[stage]);
    if (bucket === undefined) continue;
    overrides[stage] = bucket;
    last = stage;
  }
}

function sameConnection(previous: ConnectionProfile, baseUrl: string, binding: VikunjaBinding): boolean {
  return previous.baseUrl === baseUrl && previous.remoteProjectId === binding.project.id
    && previous.remoteViewId === binding.view.id;
}

function profileChanges(previous: ConnectionProfile, baseUrl: string, binding: VikunjaBinding, key: string): readonly string[] {
  const same = sameConnection(previous, baseUrl, binding);
  const label = (id: string | undefined, current: boolean): string => {
    if (id === undefined) return "(unmapped)";
    const bucket = current ? binding.buckets.find((entry) => String(entry.id) === id) : undefined;
    return bucket === undefined ? `bucket #${id}` : `${bucket.title} (#${id})`;
  };
  const changes = previous.projectKey === key ? [] : [`  Project key: ${previous.projectKey} → ${key}`];
  for (const stage of CANONICAL_STAGES) {
    const before = previous.stageMapping[stage];
    const after = binding.stageMapping[stage];
    // Bucket IDs from another server, project or view never name the same bucket.
    if (before === after && (same || before === undefined)) continue;
    changes.push(`  ${stage}: ${label(before, same)} → ${label(after, true)}`);
  }
  return changes;
}

async function setupConnection(prompts: Prompts, options: GuidedOptions): Promise<number | undefined> {
  const server = await askServer(prompts);
  if (server === undefined) return undefined;
  const { baseUrl, token } = server;
  const network = unencryptedNetwork(baseUrl);
  // askServer returns a remote plain HTTP address only after the user accepted it.
  const allowInsecureHttp = network === "remote";
  const http = new VikunjaHttp({
    baseUrl, token, signal: prompts.signal, ...(allowInsecureHttp ? { insecureHttpConsent: baseUrl } : {}),
  });
  let discovered: VikunjaBinding | undefined;
  try {
    const me = (await http.get<{ username: string }>("/user")).data;
    discovered = await discover(prompts, http, me.username);
  } catch (error) {
    if (prompts.signal.aborted) throw new SetupCancelled();
    if (!isBoardError(error) || error.code !== "ACCESS_DENIED") {
      throw connectionFailure(error, token);
    }
    print("Vikunja rejected the credentials or permissions. Check Settings > API Tokens, then connect to the existing server again to retry.");
    return undefined;
  }
  if (discovered === undefined) return undefined;
  const profile = await selectProfile(prompts, "connect", options);
  const saved = profile.previous !== undefined && sameConnection(profile.previous, baseUrl, discovered)
    ? profile.previous
    : undefined;
  const overrides: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [stage, id] of Object.entries(saved?.stageMapping ?? {})) {
    if (discovered.buckets.some((bucket) => String(bucket.id) === id)) overrides[stage] = id;
  }
  const binding = await reviewMapping(prompts, discovered, overrides, saved !== undefined);
  const suggested = saved?.projectKey ?? suggestVikunjaKey(binding.project);
  let key: string;
  while (true) {
    key = await prompts.ask("Project key", suggested);
    if (PROJECT_KEY_RE.test(key)) break;
    print("Use 1–16 letters and digits, starting with a letter.");
  }
  const changes = profile.previous === undefined ? [] : profileChanges(profile.previous, baseUrl, binding, key);
  const clients = await selectClients(prompts, options.clients);
  const pins = await selectPins(prompts, clients, profile.access);
  const locations = resolveBoardPaths();
  const unmapped = await unmappedColumnRows(http, binding);
  await confirm(prompts, profile, clients, pins, "Vikunja Connection Plan", [
    ["Server", baseUrl, network === null ? "" : `not encrypted, ${network} address`],
    ["Project", `${binding.project.title} (#${binding.project.id}) as ${key}`],
    ["Kanban view", `${binding.view.title} (#${binding.view.id})`],
    ["Profile", `${profile.name}, ${profile.access} access`],
    ...(profile.previous !== undefined && profile.previous.remoteProjectId !== binding.project.id
      ? [["", "The saved project binding will change."] as const] : []),
    ["Config", "", locations.configFile],
    ["Credentials", "", `${locations.credentialsDir} (user-only)`],
    ["Data", "", "cards stay on the Vikunja server"],
    ["Stage mapping", ""],
    ...mappingRows(binding),
    ...unmapped,
    ...(changes.length === 0 ? [] : [["Changes to the saved profile", ""] as const, ...changes.map((change) => ["", change] as const)]),
  ]);
  const result = await runVikunjaConnectCommand({
    baseUrl, allowInsecureHttp, readToken: async () => token, project: String(binding.project.id), viewId: binding.view.id,
    profileName: profile.name, projectKey: key, mappings: overrides, access: profile.access,
    verifyPlan(current, previous) {
      if (!isDeepStrictEqual(bindingSnapshot(current), bindingSnapshot(binding)) || !isDeepStrictEqual(previous, profile.previous)) changedPlan();
    },
  }).catch((error: unknown) => { throw connectionFailure(error, token); });
  print(formatVikunjaConnectHuman(result));
  return finish(profile.name, profile.access, clients, pins);
}

interface Draft {
  baseUrl: string;
  token: string;
  /** Null while the saved token is used. */
  replacement: string | null;
  http: VikunjaHttp;
  binding: VikunjaBinding;
  key: string;
  access: AccessMode;
  clients: readonly McpClientKind[];
}

type SavedConnection = ConnectionProfile & { readonly baseUrl: string };

async function savedConnections(): Promise<{ active: string; profiles: readonly SavedConnection[] }> {
  const config = await loadBoardConfig(resolveBoardPaths().configFile);
  const profiles = Object.values(config?.profiles ?? {}).filter(
    (profile): profile is SavedConnection => profile.provider === "vikunja" && profile.mode === "connect" && profile.baseUrl !== undefined,
  );
  return { active: config?.activeProfile ?? "", profiles };
}

function openHttp(prompts: Prompts, baseUrl: string, token: string): VikunjaHttp {
  return new VikunjaHttp({
    baseUrl, token, signal: prompts.signal,
    ...(unencryptedNetwork(baseUrl) === "remote" ? { insecureHttpConsent: baseUrl } : {}),
  });
}

type Session =
  | { readonly ok: true; readonly http: VikunjaHttp; readonly identity: string }
  | { readonly ok: false; readonly rejected: boolean; readonly problem: string };

/** Read the account; a failed sign-in is returned for the caller to show. */
async function signIn(prompts: Prompts, baseUrl: string, token: string): Promise<Session> {
  const http = openHttp(prompts, baseUrl, token);
  try {
    return { ok: true, http, identity: (await http.get<{ username: string }>("/user")).data.username };
  } catch (error) {
    if (prompts.signal.aborted) throw new SetupCancelled();
    if (!isBoardError(error)) throw connectionFailure(error, token);
    return { ok: false, rejected: error.code === "ACCESS_DENIED", problem: connectionFailure(error, token).message };
  }
}

/** Ask for tokens until one is accepted; Escape returns undefined. */
async function askAcceptedToken(prompts: Prompts, baseUrl: string) {
  printDetail(`  Create a token under Settings > API Tokens: ${baseUrl}/user/settings/api-tokens`);
  while (true) {
    const token = await prompts.askOrBack("API token", { secret: true });
    if (token === undefined) return undefined;
    if (token === "") { print("A Vikunja API token is required."); continue; }
    const session = await signIn(prompts, baseUrl, token);
    if (session.ok) return { token, ...session };
    print(session.rejected ? "Vikunja rejected this token. Check Settings > API Tokens and try again." : session.problem);
    if (!session.rejected) return undefined;
  }
}

/** The saved project and view as they are now, or the ones the user picks instead. */
async function savedBinding(
  prompts: Prompts, http: VikunjaHttp, identity: string, saved: SavedConnection,
): Promise<VikunjaBinding | undefined> {
  try {
    const project = (await http.get<VikunjaBinding["project"]>(`/projects/${saved.remoteProjectId}`)).data;
    const view = (await loadKanbanViews(http, project.id)).find((entry) => entry.id === saved.remoteViewId);
    if (view !== undefined) {
      const current = await loadVikunjaBinding(http, project, view, identity, {}, true);
      const overrides: Record<string, string> = {};
      for (const stage of CANONICAL_STAGES) {
        const id = saved.stageMapping[stage];
        if (id === undefined) continue;
        if (current.buckets.some((bucket) => String(bucket.id) === id)) overrides[stage] = id;
        else print(`The saved bucket #${id} for ${stage} no longer exists.`);
      }
      return { ...current, stageMapping: buildStageMapping(current.buckets, view.done_bucket_id, overrides, true) };
    }
    print(`The saved Kanban view #${saved.remoteViewId} no longer exists. Choose again.`);
  } catch (error) {
    if (!isBoardError(error) || (error.code !== "NOT_FOUND" && error.code !== "ACCESS_DENIED")) throw error;
    print(`The saved project #${saved.remoteProjectId} is not available. Choose again.`);
  }
  return discover(prompts, http, identity);
}

/** Open a saved connection with its token, asking only for what no longer works. */
async function openSaved(prompts: Prompts, saved: SavedConnection, access: AccessMode): Promise<Draft | undefined> {
  let baseUrl = saved.baseUrl;
  if (unencryptedNetwork(baseUrl) === "remote" && !(await acceptRemoteAddress(prompts, baseUrl))) {
    const address = await askAddress(prompts);
    if (address === undefined) return undefined;
    baseUrl = address;
  }
  let token: string | undefined;
  if (baseUrl === saved.baseUrl) {
    try {
      token = await loadCredential(resolveBoardPaths().credentialsDir, saved.credentialRef ?? "");
      print("Using the saved token.");
    } catch (error) {
      print(getErrorMessage(error));
    }
  }
  let replacement: string | null = null;
  let session = token === undefined ? undefined : await signIn(prompts, baseUrl, token);
  while (session === undefined || !session.ok) {
    if (session !== undefined && !session.rejected) {
      print(session.problem);
      const retry = await prompts.select("The saved server cannot be reached.", [
        { value: true, name: "Enter another address" },
        { value: false, name: "Quit setup" },
      ]);
      if (!retry) throw new SetupCancelled();
      const address = await askAddress(prompts);
      if (address === undefined) return undefined;
      baseUrl = address;
      if (baseUrl === saved.baseUrl && token !== undefined) {
        session = await signIn(prompts, baseUrl, token);
        continue;
      }
    } else if (session !== undefined) {
      print("Vikunja rejected the saved token.");
    }
    const accepted = await askAcceptedToken(prompts, baseUrl);
    if (accepted === undefined) return undefined;
    token = accepted.token;
    replacement = accepted.token;
    session = accepted;
  }
  const { http, identity } = session;
  const same = baseUrl === saved.baseUrl;
  const binding = await (same ? savedBinding(prompts, http, identity, saved) : discover(prompts, http, identity))
    .catch((error: unknown) => {
      if (error instanceof SetupCancelled) throw error;
      if (prompts.signal.aborted) throw new SetupCancelled();
      throw connectionFailure(error, token ?? "");
    });
  if (binding === undefined || token === undefined) return undefined;
  return {
    baseUrl, token, replacement, http, binding, access,
    key: sameConnection(saved, baseUrl, binding) ? saved.projectKey : suggestVikunjaKey(binding.project),
    clients: [],
  };
}

/**
 * A newly picked project or view starts from the saved choices only when it is the saved one.
 * Returns false when the user backed out, so the caller keeps the old draft.
 */
async function rebind(prompts: Prompts, saved: SavedConnection, draft: Draft, picked: VikunjaBinding): Promise<boolean> {
  if (!sameConnection(saved, draft.baseUrl, picked)) {
    draft.binding = picked;
    draft.key = suggestVikunjaKey(picked.project);
    draft.binding = await reviewMapping(prompts, picked, {}, false);
    return true;
  }
  const restored = await savedBinding(prompts, draft.http, picked.identity, saved);
  if (restored === undefined) return false;
  draft.binding = restored;
  draft.key = saved.projectKey;
  return true;
}

const UNSAVED = "Setup cancelled. Your changes were not saved. Nothing was written.";

/** Apply a new binding only as a whole; a failure or Back leaves the draft as it was. */
async function switchBinding(
  prompts: Prompts, saved: SavedConnection, draft: Draft, next: Draft, pick: () => Promise<VikunjaBinding | undefined>,
): Promise<void> {
  let picked: VikunjaBinding | undefined;
  try {
    picked = await pick();
    if (picked !== undefined && await rebind(prompts, saved, next, picked)) Object.assign(draft, next);
  } catch (error) {
    // The draft does not hold the picked binding yet, so the caller cannot see that it is lost.
    if (error instanceof SetupCancelled || prompts.signal.aborted) throw new SetupCancelled(picked === undefined ? "" : UNSAVED);
    throw connectionFailure(error, next.token);
  }
}

type Change = "review" | "mapping" | "address" | "token" | "project" | "view" | "access" | "key" | "clients" | undefined;

async function changeDraft(prompts: Prompts, saved: SavedConnection, draft: Draft, choice: Change): Promise<void> {
  const { binding } = draft;
  if (choice === "mapping") {
    const mapping = { ...binding.stageMapping } as Record<string, string>;
    try {
      draft.binding = await reviewMapping(prompts, binding, mapping, true, true);
    } catch (error) {
      // reviewMapping records each picked bucket in mapping before the draft holds it.
      if (error instanceof SetupCancelled && !isDeepStrictEqual(mapping, { ...binding.stageMapping })) throw new SetupCancelled(UNSAVED);
      throw error;
    }
  } else if (choice === "access") {
    draft.access = await prompts.select<AccessMode>("Access", [
      { value: "read", name: "Read", detail: "agents can only read cards" },
      { value: "write", name: "Read and write", detail: "agents can add and change cards" },
    ], draft.access);
  } else if (choice === "key") {
    while (true) {
      const key = await prompts.ask("Project key", draft.key);
      if (PROJECT_KEY_RE.test(key)) { draft.key = key; break; }
      print("Use 1–16 letters and digits, starting with a letter.");
    }
  } else if (choice === "clients") {
    draft.clients = await selectClients(prompts, undefined);
  } else if (choice === "token") {
    const accepted = await askAcceptedToken(prompts, draft.baseUrl);
    if (accepted === undefined) return;
    draft.token = accepted.token;
    draft.replacement = accepted.token;
    draft.http = accepted.http;
    draft.binding = { ...binding, identity: accepted.identity };
  } else if (choice === "address") {
    const baseUrl = await askAddress(prompts);
    if (baseUrl === undefined || baseUrl === draft.baseUrl) return;
    // The saved token goes only to the exact saved address.
    let next: { token: string; http: VikunjaHttp; identity: string; replacement: string | null } | undefined;
    if (baseUrl === saved.baseUrl) {
      const token = await loadCredential(resolveBoardPaths().credentialsDir, saved.credentialRef ?? "").catch(() => undefined);
      const session = token === undefined ? undefined : await signIn(prompts, baseUrl, token);
      if (token !== undefined && session?.ok === true) next = { token, ...session, replacement: null };
    }
    if (next === undefined) {
      const accepted = await askAcceptedToken(prompts, baseUrl);
      if (accepted === undefined) return;
      next = { ...accepted, replacement: accepted.token };
    }
    const { http, identity, token, replacement } = next;
    await switchBinding(prompts, saved, draft, { ...draft, baseUrl, token, http, replacement }, () => discover(prompts, http, identity));
  } else if (choice === "project") {
    await switchBinding(prompts, saved, draft, { ...draft }, async () => {
      const picked = await discover(prompts, draft.http, binding.identity);
      return picked?.project.id === binding.project.id && picked.view.id === binding.view.id ? undefined : picked;
    });
  } else if (choice === "view") {
    const views = await loadKanbanViews(draft.http, binding.project.id);
    const view = await prompts.select<(typeof views)[number] | undefined>("Kanban view", [
      ...views.map((entry) => ({ value: entry, name: entry.title, detail: `#${entry.id}` })), BACK,
    ], views.find((entry) => entry.id === binding.view.id));
    if (view === undefined || view.id === binding.view.id) return;
    await switchBinding(prompts, saved, draft, { ...draft }, () => loadVikunjaBinding(draft.http, binding.project, view, binding.identity, {}));
  }
}

function draftRows(draft: Draft): readonly Row[] {
  const network = unencryptedNetwork(draft.baseUrl);
  return [
    ["Server", draft.baseUrl, network === null ? "" : `not encrypted, ${network} address`],
    ["API token", draft.replacement === null ? "saved" : "new"],
    ["Project", `${draft.binding.project.title} (#${draft.binding.project.id})`],
    ["Kanban view", `${draft.binding.view.title} (#${draft.binding.view.id})`],
    ["Access", draft.access === "write" ? "read and write" : "read"],
    ["Project key", draft.key],
    ["Stage mapping", ""],
    ...mappingRows(draft.binding),
  ];
}

/** Old and new values of everything the update would change. */
function updateChanges(saved: SavedConnection, active: string, draft: Draft): readonly string[] {
  const { binding } = draft;
  const changes: string[] = [];
  const compare = (label: string, before: string, after: string) => {
    if (before !== after) changes.push(`  ${label}: ${before} → ${after}`);
  };
  compare("Server", saved.baseUrl, draft.baseUrl);
  if (draft.replacement !== null) changes.push("  API token: replaced");
  compare("Account", saved.identity, binding.identity);
  const moved = saved.baseUrl !== draft.baseUrl;
  if (moved || saved.remoteProjectId !== binding.project.id) changes.push(`  Project: #${saved.remoteProjectId} → ${binding.project.title} (#${binding.project.id})`);
  if (moved || saved.remoteViewId !== binding.view.id) changes.push(`  Kanban view: #${saved.remoteViewId} → ${binding.view.title} (#${binding.view.id})`);
  compare("Access", saved.access, draft.access);
  changes.push(...profileChanges(saved, draft.baseUrl, binding, draft.key));
  compare("Active board", active, saved.name);
  return changes;
}

/** What leaving the update screen would lose: the review wording, without the active-board line. */
function unappliedChanges(saved: SavedConnection, draft: Draft): readonly string[] {
  return [
    ...updateChanges(saved, saved.name, draft),
    ...(draft.clients.length === 0 ? [] : [`  MCP clients: ${draft.clients.map((client) => clientName(client)).join(", ")}`]),
  ];
}

/** Back with unapplied changes asks first; returns the user's answer. */
async function confirmLeave(prompts: Prompts, pending: readonly string[]): Promise<"review" | "edit" | "discard"> {
  printHeading("Changes not applied yet");
  for (const change of pending) print(change);
  return prompts.select<"review" | "edit" | "discard">("Leave without applying?", [
    { value: "review", name: "Review and apply" },
    { value: "edit", name: "Keep editing" },
    { value: "discard", name: "Discard changes", detail: "nothing is written" },
  ]);
}

/** Edit the draft until the user wants to review it (true) or leaves (false). */
async function editDraft(prompts: Prompts, saved: SavedConnection, active: string, draft: Draft): Promise<boolean> {
  let last: Change = "review";
  while (true) {
    printHeading(`Saved connection "${saved.name}"`);
    for (const row of draftRows(draft)) printRow(...row);
    let choice: Change = await prompts.select<Change>("What do you want to change?", [
      { value: "review", name: "Review and apply" },
      { value: "mapping", name: "Stage mapping" },
      { value: "address", name: "Server address" },
      { value: "token", name: "API token" },
      { value: "project", name: "Project" },
      { value: "view", name: "Kanban view" },
      { value: "access", name: "Access" },
      { value: "key", name: "Project key" },
      { value: "clients", name: "MCP clients", detail: draft.clients.length === 0 ? "unchanged" : draft.clients.map((client) => clientName(client)).join(", ") },
      BACK,
    ], last);
    last = "review";
    if (choice === undefined) {
      const pending = unappliedChanges(saved, draft);
      if (pending.length === 0) return false;
      const answer = await confirmLeave(prompts, pending);
      if (answer === "discard") return false;
      if (answer === "edit") continue;
      choice = "review";
    }
    if (choice !== "review") {
      try {
        await changeDraft(prompts, saved, draft, choice);
      } catch (error) {
        if (error instanceof SetupCancelled) throw error;
        if (prompts.signal.aborted) throw new SetupCancelled();
        print(connectionFailure(error, draft.token).message);
      }
      continue;
    }
    if (updateChanges(saved, active, draft).length === 0 && draft.clients.length === 0) {
      print("Nothing to apply: the saved connection is unchanged.");
      continue;
    }
    return true;
  }
}

/** Change a saved connection without entering it again (FR-03). */
async function updateConnection(prompts: Prompts, saved: SavedConnection, active: string, options: GuidedOptions): Promise<number | undefined> {
  const draft = await openSaved(prompts, saved, options.access ?? saved.access);
  if (draft === undefined) return undefined;
  draft.clients = options.clients ?? [];
  try {
    return await applyDraft(prompts, saved, active, draft);
  } catch (error) {
    // Only an interrupted screen says so; a failed apply keeps its own message.
    if (error instanceof SetupCancelled && error.message === "" && unappliedChanges(saved, draft).length > 0) throw new SetupCancelled(UNSAVED);
    throw error;
  }
}

async function applyDraft(prompts: Prompts, saved: SavedConnection, active: string, draft: Draft): Promise<number | undefined> {
  if (!(await editDraft(prompts, saved, active, draft))) return undefined;
  const profile = { name: saved.name, access: draft.access, previous: saved, managed: null };
  const changes = updateChanges(saved, active, draft);
  const pins = await selectPins(prompts, draft.clients, draft.access);
  await confirm(prompts, profile, draft.clients, pins, "Review changes", [
    ...(changes.length === 0 ? [["Connection", "unchanged"] as const] : changes.map((change) => ["", change] as const)),
    ...(await unmappedColumnRows(draft.http, draft.binding)),
  ]);
  // Registering clients alone leaves the saved connection and its running sessions untouched.
  if (changes.length === 0) {
    const current = await loadBoardConfig(resolveBoardPaths().configFile);
    if (current?.activeProfile !== active || !isDeepStrictEqual(current.profiles[saved.name], saved)) changedPlan();
    return finish(saved.name, saved.access, draft.clients, pins);
  }
  const { binding, baseUrl, token } = draft;
  const result = await runVikunjaConnectCommand({
    baseUrl, allowInsecureHttp: unencryptedNetwork(baseUrl) === "remote", readToken: async () => token,
    project: String(binding.project.id), viewId: binding.view.id, profileName: saved.name, projectKey: draft.key,
    mappings: binding.stageMapping as Record<string, string>, exactMappings: true, access: draft.access,
    expectedActiveProfile: active,
    verifyPlan(current, previous) {
      if (!isDeepStrictEqual(bindingSnapshot(current), bindingSnapshot(binding)) || !isDeepStrictEqual(previous, saved)) changedPlan();
    },
  }).catch((error: unknown) => { throw connectionFailure(error, token); });
  print(formatVikunjaConnectHuman(result));
  return finish(saved.name, draft.access, draft.clients, pins);
}

/** Offer the saved connections first; undefined means the user wants to set up something else. */
async function offerSaved(prompts: Prompts, options: GuidedOptions): Promise<number | undefined> {
  while (true) {
    const { active, profiles } = await savedConnections();
    const named = profiles.find((profile) => profile.name === options.profileName);
    if (profiles.length === 0 || (options.profileName !== undefined && named === undefined)) return undefined;
    const choice = named ?? await prompts.select<SavedConnection | null>("What do you want to do?", [
      ...profiles.map((profile) => ({
        value: profile,
        name: `Update ${profile.name}`,
        detail: `${profile.baseUrl} · ${profile.projectKey} (#${profile.remoteProjectId})${profile.name === active ? ", active" : ""}`,
      })),
      { value: null, name: "Set up something else" },
    ], profiles.find((profile) => profile.name === active));
    if (choice === null) return undefined;
    const result = await updateConnection(prompts, choice, active, options);
    if (result !== undefined) return result;
    // Going back from a connection named on the command line leads to a new setup.
    if (named !== undefined) return undefined;
  }
}

async function setupManaged(prompts: Prompts, mode: InstallMode, options: GuidedOptions): Promise<number | undefined> {
  const profile = await selectProfile(prompts, mode, options);
  let port = profile.managed?.port ?? DEFAULT_MANAGED_PORT;
  while (profile.managed === null && !(await isLoopbackPortFree(port))) {
    const answer = await prompts.askOrBack(`Port ${port} is occupied. Enter a different port`);
    if (answer === undefined) return undefined;
    const candidate = Number(answer);
    if (/^\d+$/.test(answer) && candidate >= 1 && candidate <= 65535) port = candidate;
    else print("Enter a port between 1 and 65535.");
  }
  const args = { mode, profileName: profile.name, access: profile.access, port };
  const preview = await runProvisionCommand({ ...args, preview: true, confirm: async () => false });
  const clients = await selectClients(prompts, options.clients);
  const pins = await selectPins(prompts, clients, profile.access);
  const background = new Set(["Upstream", "License", "Downloads", "Storage", "Credentials"]);
  const [title = "", ...planLines] = formatProvisionHuman(preview).split("\n").filter(Boolean);
  await confirm(prompts, profile, clients, pins, title, [
    ...planLines.map((line): Row => {
      const [, label = "", value = ""] = /^([^:]+):\s+(.*)$/.exec(line) ?? ["", "", line];
      return background.has(label) ? [label, "", value] : [label, value];
    }),
    ["Project", profile.previous?.projectKey ?? STARTER_PROJECT_IDENTIFIER, profile.previous === undefined ? "starter project" : ""],
  ]);
  const result = await runProvisionCommand({
    ...args,
    confirm: async (plan) => {
      const locations = resolveBoardPaths();
      const current = await loadBoardConfig(locations.configFile);
      const managed = await loadManagedRecord(locations.stateDir, profile.name);
      if (!isDeepStrictEqual(plan, preview.plan) || !isDeepStrictEqual(current?.profiles[profile.name], profile.previous)
        || !isDeepStrictEqual(managed, profile.managed)) changedPlan();
      return true;
    },
  });
  print(formatProvisionHuman(result));
  return finish(profile.name, profile.access, clients, pins);
}

const installChoices: Readonly<Record<InstallMode, { name: string; detail: string }>> = {
  "install-native": { name: "Install locally", detail: "runs on this computer, no Docker" },
  "install-compose": { name: "Install locally with Docker", detail: "runs in Docker on this computer" },
};

/** List every way to use Vikunja; unavailable ones carry their reason (AC-152, AC-190). */
async function vikunjaChoices(options: GuidedOptions): Promise<readonly Choice<SetupMode | undefined>[]> {
  const locations = resolveBoardPaths();
  const platform = currentPlatform();
  let storageProblem: string | undefined;
  try {
    assertCredentialStorageSupported();
  } catch (error) {
    storageProblem = getErrorMessage(error);
  }
  const installs = await Promise.all(getInstallMethods().map(async (method) => {
    const choice = { value: method.mode, ...installChoices[method.mode] };
    const qualification = method.qualification(platform);
    if (!qualification.qualified || !qualification.automaticFirstAccess) {
      return { ...choice, unavailable: qualification.reason ?? "not qualified on this platform" };
    }
    const profileName = options.profileName && PROFILE_NAME.test(options.profileName)
      ? options.profileName
      : providerDefaults[method.mode];
    const preflight = await method.preflight({
      profileName, platform, port: DEFAULT_MANAGED_PORT, baseUrl: `http://127.0.0.1:${DEFAULT_MANAGED_PORT}`,
      instanceDir: path.join(locations.dataDir, "managed", profileName),
    });
    return preflight.available ? choice : { ...choice, unavailable: preflight.reason ?? "prerequisites not met" };
  }));
  return [
    {
      value: "connect", name: "Connect an existing server", detail: "needs its address and an API token",
      ...(storageProblem === undefined ? {} : { unavailable: storageProblem }),
    },
    ...installs,
    BACK,
  ];
}

export async function runGuidedInit(options: GuidedOptions): Promise<number> {
  const prompts = createPrompts();
  try {
    print("FaberSEP Board — Guided Setup");
    const updated = await offerSaved(prompts, options);
    if (updated !== undefined) return updated;
    while (true) {
      const provider = await prompts.select("Where should your board live?", [
        { value: "sqlite", name: "Local SQLite", detail: "private file on this computer, no server" },
        { value: "vikunja", name: "Vikunja", detail: "web board on your own server or this computer" },
      ]);
      if (provider === "sqlite") return await setupSqlite(prompts, options);
      while (true) {
        const mode = await prompts.select("How do you want to use Vikunja?", await vikunjaChoices(options));
        if (mode === undefined || mode === "embedded") break;
        const result = mode === "connect"
          ? await setupConnection(prompts, options)
          : await setupManaged(prompts, mode, options);
        if (result !== undefined) return result;
      }
    }
  } catch (error) {
    if (!(error instanceof SetupCancelled)) throw error;
    print(error.message === "" ? "Setup cancelled. Nothing was changed." : error.message);
    return 1;
  } finally {
    prompts.close();
  }
}
