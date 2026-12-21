import * as path from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { isDeepStrictEqual, stripVTControlCharacters } from "node:util";
import { assertCredentialStorageSupported } from "../config/credentials.js";
import { resolveBoardPaths } from "../config/paths.js";
import { DEFAULT_PROFILE_NAME, loadBoardConfig } from "../config/store.js";
import { BoardError, getErrorMessage, isBoardError } from "../domain/errors.js";
import { CANONICAL_STAGES, type AccessMode, type ConnectionProfile, type SetupMode } from "../domain/types.js";
import { MCP_CLIENTS, clientConfigFile, formatRegistrations, registerMcpClients, type McpClientKind } from "../mcp/clients.js";
import { STARTER_PROJECT_IDENTIFIER } from "../provisioning/bootstrap.js";
import { getInstallMethods } from "../provisioning/methods.js";
import { DEFAULT_MANAGED_PORT, formatProvisionHuman, runProvisionCommand } from "../provisioning/orchestrator.js";
import { currentPlatform } from "../provisioning/plans.js";
import { isLoopbackPortFree } from "../provisioning/preflight.js";
import { loadManagedRecord } from "../provisioning/state.js";
import type { InstallMode } from "../provisioning/types.js";
import { normalizeVikunjaBaseUrl, VikunjaHttp } from "../providers/vikunja/http.js";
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

interface GuidedOptions {
  readonly profileName?: string;
  readonly access?: AccessMode;
  readonly clients?: readonly McpClientKind[];
}

class SetupCancelled extends Error {}

function print(value: string): void {
  process.stdout.write(`${stripVTControlCharacters(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")}\n`);
}

function createPrompts() {
  const abort = new AbortController();
  let hidden = false;
  const output = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      if (!hidden) process.stdout.write(chunk);
      callback();
    },
  });
  const input = process.stdin;
  const terminal = createInterface({ input, output, terminal: true, historySize: 0 });
  const checkKey = (_character: string, key?: { ctrl?: boolean; name?: string }): void => {
    if (key?.ctrl && key.name === "d") terminal.close();
  };
  input.prependListener("keypress", checkKey);
  terminal.on("SIGINT", () => terminal.close());
  terminal.once("close", () => {
    input.off("keypress", checkKey);
    abort.abort();
  });

  return {
    close: () => terminal.close(),
    signal: abort.signal,
    async ask(label: string, secret = false): Promise<string> {
      if (abort.signal.aborted) throw new SetupCancelled();
      hidden = secret;
      if (secret) process.stdout.write(label);
      try {
        return (await terminal.question(secret ? "" : label, { signal: abort.signal })).trim();
      } catch (error) {
        if (abort.signal.aborted) throw new SetupCancelled();
        throw error;
      } finally {
        if (secret) process.stdout.write("\n");
        hidden = false;
      }
    },
  };
}

type Prompts = ReturnType<typeof createPrompts>;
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
    const name = options.profileName ?? ((await prompts.ask(`Profile [${suggested}]: `)) || suggested);
    const valid = PROFILE_NAME.test(name) && !(name in Object.prototype);
    const previous = config?.profiles[name];
    const managed = valid ? await loadManagedRecord(locations.stateDir, name) : null;
    const install = mode === "install-native" || mode === "install-compose";
    const compatible = valid && (previous === undefined || previous.mode === mode)
      && (install ? (managed?.mode === mode || (managed === null && previous === undefined)) : managed === null);
    if (compatible) {
      const defaultAccess = previous?.access ?? "read";
      let access = options.access;
      while (access === undefined) {
        const answer = (await prompts.ask(`Access (read/write) [${defaultAccess}]: `)) || defaultAccess;
        if (answer === "read" || answer === "write") access = answer;
        else print("Enter read or write.");
      }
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
  if (explicit !== undefined) return explicit;
  while (true) {
    const answer = await prompts.ask(`MCP clients (comma-separated: ${MCP_CLIENTS.join(", ")}) [none]: `);
    if (answer === "") return [];
    const selected = answer.split(",").map((item) => item.trim());
    if (selected.every((item): item is McpClientKind => MCP_CLIENTS.some((client) => client === item))) return selected;
    print("Choose client names from the list, separated by commas.");
  }
}

async function confirm(
  prompts: Prompts,
  profile: Awaited<ReturnType<typeof selectProfile>>,
  clients: readonly McpClientKind[],
  summary: string,
): Promise<void> {
  print(`\n${summary}`);
  if (profile.previous !== undefined) {
    const previous = profile.previous;
    print(`Existing profile "${profile.name}" will be reused or updated. Current project: ${previous.projectKey}${previous.remoteProjectId === undefined ? "" : ` (#${previous.remoteProjectId}, view #${previous.remoteViewId}, ${previous.baseUrl})`}. Access: ${previous.access} → ${profile.access}.`);
  }
  if (clients.length === 0) print("MCP clients: none selected");
  for (const client of new Set(clients)) {
    const options = { clients: [client], profileName: profile.name, access: profile.access, preview: true };
    try {
      print(formatRegistrations(await registerMcpClients(options)).join("\n"));
    } catch (error) {
      print(`${client}: cannot plan registration for ${clientConfigFile(client, options)}. ${getErrorMessage(error)}`);
    }
  }
  const answer = (await prompts.ask("Apply this setup? [y/N]: ")).toLowerCase();
  if (answer !== "y" && answer !== "yes") throw new SetupCancelled();
  prompts.close();
}

async function finish(profileName: string, access: AccessMode, clients: readonly McpClientKind[]): Promise<number> {
  let failed = false;
  for (const client of new Set(clients)) {
    try {
      print(formatRegistrations(await registerMcpClients({ clients: [client], profileName, access })).join("\n"));
    } catch (error) {
      failed = true;
      print(`${client}: registration failed. ${getErrorMessage(error)}`);
      print(`Retry with: faber-board mcp register --client ${client} --profile ${profileName} --access ${access}`);
    }
  }
  print("\nNext: faber-board doctor\n      faber-board list\n      faber-board mcp register --help");
  return failed ? 1 : 0;
}

async function setupSqlite(prompts: Prompts, options: GuidedOptions): Promise<number> {
  const profile = await selectProfile(prompts, "embedded", options);
  const clients = await selectClients(prompts, options.clients);
  const args = {
    profileName: profile.name,
    access: profile.access,
    verifyProfile(previous: ConnectionProfile | undefined) {
      if (!isDeepStrictEqual(previous, profile.previous)) changedPlan();
    },
  };
  const plan = await runInitCommand({ ...args, preview: true });
  if (!plan.preview) throw new Error("Expected a SQLite setup preview.");
  await confirm(prompts, profile, clients, [
    "Local SQLite Setup Plan",
    `Profile: ${plan.profileName} | Access: ${plan.access}`,
    `Project: ${plan.projectKey} | Identity: ${plan.identity}`,
    `Config: ${plan.configFile}`,
    `Database: ${plan.databasePath}`,
    `Audit log: ${plan.auditLogFile}`,
  ].join("\n"));
  print(formatInitHuman(await runInitCommand(args)));
  return finish(profile.name, profile.access, clients);
}

async function discover(prompts: Prompts, http: VikunjaHttp, identity: string): Promise<VikunjaBinding | undefined> {
  let page = 1;
  while (true) {
    const listed = await listVikunjaProjects(http, page);
    const { hasNext } = listed;
    // Vikunja also lists Favorites and saved filters here, with negative IDs.
    const projects = listed.projects.filter((project) => project.id > 0);
    if (projects.length === 0 && page === 1 && !hasNext) {
      print("No accessible Vikunja projects. Ask the operator for access to a project with a Kanban view.");
      if ((await prompts.ask("Return to provider selection or quit? [back/quit]: ")).toLowerCase() === "quit") throw new SetupCancelled();
      return undefined;
    }
    for (const project of projects) print(`  ${project.id}: ${project.title}`);
    const choice = (await prompts.ask(`Project ID${hasNext ? " or next" : ""}${page > 1 ? " or previous" : ""} (or back): `)).toLowerCase();
    if (choice === "back") return undefined;
    if (choice === "next" && hasNext) { page += 1; continue; }
    if (choice === "previous" && page > 1) { page -= 1; continue; }
    const project = projects.find((entry) => String(entry.id) === choice);
    if (project === undefined) { print("Choose a listed project ID."); continue; }
    const views = await loadKanbanViews(http, project.id);
    if (views.length === 0) {
      print("This project has no Kanban view. Choose another project or exit with Ctrl-C.");
      continue;
    }
    for (const view of views) print(`  ${view.id}: ${view.title}`);
    while (true) {
      const selected = await prompts.ask(`Kanban view ID${views.length === 1 ? ` [${views[0]?.id}]` : ""} (or back): `);
      if (selected === "back") break;
      const view = selected === "" && views.length === 1 ? views[0] : views.find((item) => String(item.id) === selected);
      if (view !== undefined) return loadVikunjaBinding(http, project, view, identity, {});
      print("Choose a listed Kanban view ID.");
    }
  }
}

function connectionFailure(error: unknown, token: string): BoardError {
  return new BoardError({
    code: isBoardError(error) ? error.code : "PROVIDER_ERROR",
    message: getErrorMessage(error).replaceAll(token, "[REDACTED]"),
  });
}

function mappingSummary(binding: VikunjaBinding): string {
  return CANONICAL_STAGES.map((stage) => {
    const id = binding.stageMapping[stage];
    const bucket = binding.buckets.find((entry) => String(entry.id) === id);
    return `  ${stage}: ${bucket === undefined ? "(unmapped)" : `${bucket.title} (#${bucket.id})`}`;
  }).join("\n");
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
  try {
    assertCredentialStorageSupported();
  } catch (error) {
    print(`Connecting an existing Vikunja is unavailable on this platform. ${getErrorMessage(error)}`);
    return undefined;
  }
  let baseUrl: string;
  while (true) {
    const address = await prompts.ask("Vikunja URL (or back): ");
    if (address === "back") return undefined;
    try {
      baseUrl = normalizeVikunjaBaseUrl(address);
      break;
    } catch (error) {
      print(getErrorMessage(error));
    }
  }
  const token = await prompts.ask("Vikunja API token (input hidden): ", true);
  if (token === "") {
    print("A Vikunja API token is required. Choose existing Vikunja again to retry.");
    return undefined;
  }
  const http = new VikunjaHttp({ baseUrl, token, signal: prompts.signal });
  let discovered: VikunjaBinding | undefined;
  try {
    const me = (await http.get<{ username: string }>("/user")).data;
    discovered = await discover(prompts, http, me.username);
  } catch (error) {
    if (prompts.signal.aborted) throw new SetupCancelled();
    if (!isBoardError(error) || error.code !== "ACCESS_DENIED") {
      throw connectionFailure(error, token);
    }
    print("Vikunja rejected the credentials or permissions. Check Settings > API Tokens and choose existing Vikunja again to retry.");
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
  let binding: VikunjaBinding = {
    ...discovered,
    stageMapping: buildStageMapping(discovered.buckets, discovered.view.done_bucket_id, overrides),
  };
  print(`${saved === undefined ? "Suggested" : "Saved"} stage mapping:\n${mappingSummary(binding)}`);
  for (const bucket of binding.buckets) print(`  Bucket ${bucket.id}: ${bucket.title}`);
  while (true) {
    const entry = await prompts.ask("Override stage=bucket ID [Enter to continue]: ");
    if (entry === "") break;
    const [stage, ...parts] = entry.split("=");
    const bucket = parts.join("=").trim();
    const next = { ...overrides, [stage?.trim() ?? ""]: bucket };
    try {
      const stageMapping = buildStageMapping(binding.buckets, binding.view.done_bucket_id, next);
      Object.assign(overrides, next);
      binding = { ...binding, stageMapping };
      print(mappingSummary(binding));
    } catch (error) {
      print(getErrorMessage(error));
    }
  }
  const suggested = saved?.projectKey ?? suggestVikunjaKey(binding.project);
  let key: string;
  while (true) {
    key = (await prompts.ask(`Project key [${suggested}]: `)) || suggested;
    if (PROJECT_KEY_RE.test(key)) break;
    print("Use 1–16 letters and digits, starting with a letter.");
  }
  const changes = profile.previous === undefined ? [] : profileChanges(profile.previous, baseUrl, binding, key);
  const clients = await selectClients(prompts, options.clients);
  const locations = resolveBoardPaths();
  await confirm(prompts, profile, clients, [
    "Vikunja Connection Plan",
    `Server: ${baseUrl}`,
    `Project: ${binding.project.title} (#${binding.project.id}) as ${key}`,
    `Kanban view: ${binding.view.title} (#${binding.view.id})`,
    `Profile: ${profile.name} | Access: ${profile.access}`,
    profile.previous !== undefined && profile.previous.remoteProjectId !== binding.project.id ? "The saved project binding will change." : "",
    `Config: ${locations.configFile}`,
    `Private credential storage: ${locations.credentialsDir}`,
    `Stage mapping:\n${mappingSummary(binding)}`,
    changes.length === 0 ? "" : `Changes to the saved profile:\n${changes.join("\n")}`,
  ].filter(Boolean).join("\n"));
  const result = await runVikunjaConnectCommand({
    baseUrl, readToken: async () => token, project: String(binding.project.id), viewId: binding.view.id,
    profileName: profile.name, projectKey: key, mappings: overrides, access: profile.access,
    verifyPlan(current, previous) {
      const snapshot = (value: VikunjaBinding) => ({
        ...value,
        project: { id: value.project.id, title: value.project.title, identifier: value.project.identifier },
        view: { id: value.view.id, title: value.view.title, done: value.view.done_bucket_id },
        buckets: value.buckets.map(({ id, title }) => ({ id, title })),
      });
      if (!isDeepStrictEqual(snapshot(current), snapshot(binding)) || !isDeepStrictEqual(previous, profile.previous)) changedPlan();
    },
  }).catch((error: unknown) => { throw connectionFailure(error, token); });
  print(formatVikunjaConnectHuman(result));
  return finish(profile.name, profile.access, clients);
}

async function setupManaged(prompts: Prompts, mode: InstallMode, options: GuidedOptions): Promise<number | undefined> {
  const profile = await selectProfile(prompts, mode, options);
  let port = profile.managed?.port ?? DEFAULT_MANAGED_PORT;
  while (profile.managed === null && !(await isLoopbackPortFree(port))) {
    const answer = await prompts.ask(`Port ${port} is occupied. Enter a different port or back: `);
    if (answer === "back") return undefined;
    const candidate = Number(answer);
    if (/^\d+$/.test(answer) && candidate >= 1 && candidate <= 65535) port = candidate;
    else print("Enter a port between 1 and 65535.");
  }
  const args = { mode, profileName: profile.name, access: profile.access, port };
  const preview = await runProvisionCommand({ ...args, preview: true, confirm: async () => false });
  const clients = await selectClients(prompts, options.clients);
  await confirm(prompts, profile, clients, `${formatProvisionHuman(preview)}\nProject: ${profile.previous?.projectKey ?? `${STARTER_PROJECT_IDENTIFIER} (starter project)`}`);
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
  return finish(profile.name, profile.access, clients);
}

export async function runGuidedInit(options: GuidedOptions): Promise<number> {
  const prompts = createPrompts();
  try {
    print("FaberSEP Board — Guided Setup");
    const locations = resolveBoardPaths();
    const platform = currentPlatform();
    const methods = [];
    for (const method of getInstallMethods()) {
      const qualification = method.qualification(platform);
      if (!qualification.qualified || !qualification.automaticFirstAccess) {
        print(`${method.displayName} unavailable: ${qualification.reason ?? "unqualified on this platform"}.`);
        continue;
      }
      const profileName = options.profileName && PROFILE_NAME.test(options.profileName)
        ? options.profileName
        : providerDefaults[method.mode];
      const preflight = await method.preflight({
        profileName, platform, port: DEFAULT_MANAGED_PORT, baseUrl: `http://127.0.0.1:${DEFAULT_MANAGED_PORT}`,
        instanceDir: path.join(locations.dataDir, "managed", profileName),
      });
      if (preflight.available) methods.push(method);
      else print(`${method.displayName} unavailable: ${preflight.reason ?? "prerequisites not met"}.`);
    }
    while (true) {
      print(`  1. Local SQLite — private database at ${locations.defaultDatabaseFile}, single machine, no server required (https://www.sqlite.org/copyright.html)`);
      print(`  2. Connect existing Vikunja — requires HTTPS (except loopback), an API token and a Kanban project. Data stays on that server (https://vikunja.io/).`);
      for (const [index, method] of methods.entries()) {
        print(`  ${index + 3}. Install local Vikunja (${method.displayName}) — loopback only, data under ${locations.dataDir} (https://vikunja.io/).`);
      }
      const choice = (await prompts.ask("Choose a provider [1] (or quit): ")) || "1";
      if (choice === "quit") throw new SetupCancelled();
      if (choice === "1") return await setupSqlite(prompts, options);
      if (choice === "2") {
        const result = await setupConnection(prompts, options);
        if (result !== undefined) return result;
        continue;
      }
      const method = /^\d+$/.test(choice) ? methods[Number(choice) - 3] : undefined;
      if (method === undefined) { print("Choose a listed provider number."); continue; }
      const result = await setupManaged(prompts, method.mode, options);
      if (result !== undefined) return result;
    }
  } catch (error) {
    if (!(error instanceof SetupCancelled)) throw error;
    print("Setup cancelled. Nothing was changed.");
    return 1;
  } finally {
    prompts.close();
  }
}
