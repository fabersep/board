import { resolveBoardPaths } from "../config/paths.js";
import { DEFAULT_PROFILE_NAME, loadBoardConfig } from "../config/store.js";
import { BoardError, getErrorMessage, isBoardError } from "../domain/errors.js";
import type { AccessMode, ProviderKind, SetupMode } from "../domain/types.js";
import { MCP_CLIENTS, clientConfigFile, clientName, formatRegistrations, isBoardRegistered, registerMcpClients, type McpClientKind } from "../mcp/clients.js";
import { pinsOn } from "../pins/block.js";
import { DEFAULT_PIN_IDS, PINS } from "../pins/catalog.js";
import { applyPins, openGlobalPins, planGlobalPins, retryCommand, type PinFile, type PinPlan } from "../pins/files.js";
import { loadManagedRecord } from "../provisioning/state.js";
import { formatPinOutcomes } from "./pins.js";
import { print, printDetail, printHeading, printRow, SetupCancelled, type Prompts } from "./prompts.js";

/** Steps of the guided setup that every kind of board shares (FR-03). */

export interface GuidedOptions {
  readonly profileName?: string;
  readonly access?: AccessMode;
  readonly clients?: readonly McpClientKind[];
}

export type Row = readonly [label: string, value: string, detail?: string];

export const PROFILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const providerDefaults: Readonly<Record<SetupMode, string>> = {
  embedded: DEFAULT_PROFILE_NAME,
  connect: "vikunja",
  "install-native": "local-vikunja",
  "install-compose": "local-vikunja",
};

export function changedPlan(): never {
  throw new BoardError({ code: "CONFLICT", message: "The confirmed setup plan changed. Run faber-board init to review it again." });
}

export async function selectProfile(
  prompts: Prompts, mode: SetupMode, options: GuidedOptions,
  provider: ProviderKind = mode === "embedded" ? "sqlite" : "vikunja",
) {
  const fallbackName = provider === "github" ? "github" : providerDefaults[mode];
  const locations = resolveBoardPaths();
  const config = await loadBoardConfig(locations.configFile);
  const active = config?.activeProfile;
  let suggested = mode === "embedded" && active && config?.profiles[active]?.mode === mode
    ? active
    : fallbackName;
  while (true) {
    const name = options.profileName ?? await prompts.ask("Profile name", suggested);
    const valid = PROFILE_NAME.test(name) && !(name in Object.prototype);
    const previous = config?.profiles[name];
    const managed = valid ? await loadManagedRecord(locations.stateDir, name) : null;
    const install = mode === "install-native" || mode === "install-compose";
    const compatible = valid && (previous === undefined || (previous.mode === mode && previous.provider === provider))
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
    suggested = suggested === fallbackName ? `${suggested}-2` : fallbackName;
  }
}

export async function selectClients(prompts: Prompts, explicit: GuidedOptions["clients"]): Promise<readonly McpClientKind[]> {
  return explicit ?? prompts.selectMany("MCP clients to connect", MCP_CLIENTS.map((client) => ({
    value: client, name: clientName(client), detail: clientConfigFile(client),
  })));
}

export interface PinChoices {
  readonly plans: readonly PinPlan[];
  /** Tools whose pins could not be read, with the reason. */
  readonly failed: ReadonlyMap<McpClientKind, string>;
}

/** Choose the workflow pins for the chosen tools; nothing is written here (Feature 06, FR-03). */
export async function selectPins(prompts: Prompts, clients: readonly McpClientKind[], access: AccessMode): Promise<PinChoices> {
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

export async function confirm(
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
    const place = previous.repository !== undefined
      ? ` (${previous.repository})`
      : previous.remoteProjectId === undefined ? "" : ` (#${previous.remoteProjectId}, view #${previous.remoteViewId}, ${previous.baseUrl})`;
    print(`Existing profile "${profile.name}" will be reused or updated. Current project: ${previous.projectKey}${place}. Access: ${previous.access} → ${profile.access}.`);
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

export async function finish(profileName: string, access: AccessMode, clients: readonly McpClientKind[], pins: PinChoices): Promise<number> {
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

export function connectionFailure(error: unknown, token: string): BoardError {
  return new BoardError({
    code: isBoardError(error) ? error.code : "PROVIDER_ERROR",
    message: token === "" ? getErrorMessage(error) : getErrorMessage(error).replaceAll(token, "[REDACTED]"),
  });
}

export const UNSAVED = "Setup cancelled. Your changes were not saved. Nothing was written.";

/** Back with unapplied changes asks first; returns the user's answer. */
export async function confirmLeave(prompts: Prompts, pending: readonly string[]): Promise<"review" | "edit" | "discard"> {
  printHeading("Changes not applied yet");
  for (const change of pending) print(change);
  return prompts.select<"review" | "edit" | "discard">("Leave without applying?", [
    { value: "review", name: "Review and apply" },
    { value: "edit", name: "Keep editing" },
    { value: "discard", name: "Discard changes", detail: "nothing is written" },
  ]);
}

