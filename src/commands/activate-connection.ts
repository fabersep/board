import { unlink } from "node:fs/promises";
import { withFileLock } from "../audit/lock.js";
import { credentialFile, saveCredential } from "../config/credentials.js";
import type { BoardPaths } from "../config/paths.js";
import { ensurePrivateDir, ensurePrivateFile } from "../config/permissions.js";
import { activateProfile, loadBoardConfig } from "../config/store.js";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import type { ConnectionProfile } from "../domain/types.js";

/** Save the token and activate the profile of a verified connection to a remote service (FR-03). */

export interface ActivationOptions {
  readonly paths: BoardPaths;
  readonly profile: ConnectionProfile;
  readonly previous: ConnectionProfile | undefined;
  readonly credentialRef: string;
  readonly token: string;
  /** Remove the new token file when activation fails, once no saved profile uses it. */
  readonly cleanupOnFailure: boolean;
  /** Refuse when another profile became active since the plan was shown. */
  readonly expectedActiveProfile?: string;
}

/** Returns a warning when the token file the profile used before could not be removed. */
export async function activateConnection(options: ActivationOptions): Promise<string | undefined> {
  const { paths, profile, previous, credentialRef } = options;
  await ensurePrivateDir(paths.configDir);
  await ensurePrivateDir(paths.stateDir);
  await ensurePrivateFile(paths.auditLogFile);
  await saveCredential(paths.credentialsDir, credentialRef, options.token);
  try {
    await activateProfile(paths.configFile, profile, previous, options.expectedActiveProfile);
  } catch (error) {
    if (options.cleanupOnFailure) await removeStagedToken(paths, credentialRef, error);
    throw error;
  }
  return removeReplacedToken(paths, previous?.credentialRef);
}

async function removeStagedToken(paths: BoardPaths, credentialRef: string, cause: unknown): Promise<void> {
  await withFileLock(paths.configFile, async () => {
    const current = await loadBoardConfig(paths.configFile);
    if (!Object.values(current?.profiles ?? {}).some((saved) => saved.credentialRef === credentialRef)) {
      await unlink(credentialFile(paths.credentialsDir, credentialRef));
    }
  }).catch(() => {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: "Activation failed and Board could not confirm safe cleanup of the staged token. Review the profile before retrying.",
      cause,
    });
  });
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
