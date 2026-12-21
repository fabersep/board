import * as fs from "node:fs/promises";
import { BoardError } from "../domain/errors.js";
import { resolveContainedPath } from "./paths.js";
import { checkPrivatePermissions, ensurePrivateDir, writePrivateFileAtomic } from "./permissions.js";

/**
 * User-only credential storage (FR-05, SEC-01, SEC-06).
 *
 * A profile stores only a reference name; the secret lives in a 0600 file inside the
 * private credentials directory and never in config, arguments, previews or logs.
 */

const CREDENTIAL_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function credentialFile(credentialsDir: string, ref: string): string {
  if (!CREDENTIAL_REF_RE.test(ref)) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: "Credential reference contains unsupported characters.",
    });
  }
  return resolveContainedPath(credentialsDir, `${ref}.secret`);
}

export function assertCredentialStorageSupported(): void {
  if (process.platform === "win32") {
    throw new BoardError({ code: "PERMISSION_ERROR", message: "Board cannot verify current-user-only credential storage on Windows." });
  }
}

export async function saveCredential(credentialsDir: string, ref: string, secret: string): Promise<void> {
  assertCredentialStorageSupported();
  await ensurePrivateDir(credentialsDir);
  const permission = await checkPrivatePermissions(credentialsDir);
  if (!permission.secure) {
    throw new BoardError({ code: "PERMISSION_ERROR", message: "Private credential storage could not be verified." });
  }
  await writePrivateFileAtomic(credentialFile(credentialsDir, ref), secret);
}

export async function loadCredential(credentialsDir: string, ref: string): Promise<string> {
  const file = credentialFile(credentialsDir, ref);
  for (const target of [credentialsDir, file]) {
    const permission = await checkPrivatePermissions(target);
    if (permission.exists && !permission.secure) {
      throw new BoardError({ code: "PERMISSION_ERROR", message: "Private credential storage could not be verified. Run faber-board doctor for details." });
    }
  }
  try {
    const value = (await fs.readFile(file, "utf8")).trim();
    if (value.length > 0) {
      return value;
    }
  } catch (err: unknown) {
    throw new BoardError({
      code: "CONFIG_INVALID",
      message: `Stored credential "${ref}" is missing or unreadable. Run \`faber-board init\` again to reconnect.`,
      cause: err,
    });
  }
  throw new BoardError({
    code: "CONFIG_INVALID",
    message: `Stored credential "${ref}" is empty. Run \`faber-board init\` again to reconnect.`,
  });
}
