import { BoardError } from "../domain/errors.js";
import type { ConnectionProfile } from "../domain/types.js";
import { getInstallMethods } from "./methods.js";
import { currentPlatform } from "./plans.js";
import { loadManagedRecord, type ManagedRecord } from "./state.js";

export function matchesManagedProfile(profile: ConnectionProfile, record: ManagedRecord): boolean {
  return profile.provider === "vikunja" &&
    profile.mode === record.mode &&
    profile.name === record.profileName &&
    profile.identity === record.username &&
    profile.baseUrl === record.baseUrl &&
    record.baseUrl === `http://127.0.0.1:${record.port}` &&
    profile.credentialRef === record.credentialRef &&
    profile.remoteProjectId === record.projectId &&
    profile.remoteViewId === record.viewId;
}

export async function identifyManagedService(record: ManagedRecord) {
  const method = getInstallMethods().find((candidate) => candidate.mode === record.mode);
  if (method === undefined) {
    throw new BoardError({ code: "UNSUPPORTED_OPERATION", message: "The managed installation method is unavailable." });
  }
  const context = {
    profileName: record.profileName,
    instanceDir: record.instanceDir,
    port: record.port,
    baseUrl: record.baseUrl,
    platform: currentPlatform(),
  };
  return { status: await method.identify(context, record.identity), method, context };
}

export async function assertManagedConnection(profile: ConnectionProfile, stateDir: string): Promise<void> {
  if (profile.mode !== "install-native" && profile.mode !== "install-compose") return;
  const record = await loadManagedRecord(stateDir, profile.name);
  if (record === null || !matchesManagedProfile(profile, record)) {
    throw new BoardError({ code: "CONFLICT", message: "The managed Board profile does not match its setup record." });
  }
  const { status } = await identifyManagedService(record);
  if (status.state !== "owned-running") {
    throw new BoardError({ code: "CONFLICT", message: "The managed Board service could not be verified. Run faber-board doctor and follow its recovery instructions." });
  }
}
