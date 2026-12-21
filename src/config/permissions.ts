import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { BoardError } from "../domain/errors.js";

/**
 * Private user-only storage helpers (0700 dirs, 0600 files on POSIX).
 * Enforces FR-03, FR-05, AC-13, AC-102.
 */

export const PRIVATE_DIR_MODE = 0o700;
export const PRIVATE_FILE_MODE = 0o600;

export interface PermissionCheckResult {
  readonly path: string;
  readonly exists: boolean;
  readonly secure: boolean;
  readonly modeOctal?: string;
  readonly message: string;
}

export async function ensurePrivateDir(dirPath: string): Promise<void> {
  try {
    await fs.mkdir(dirPath, { recursive: true, mode: PRIVATE_DIR_MODE });
    if (process.platform !== "win32") {
      await fs.chmod(dirPath, PRIVATE_DIR_MODE);
    }
  } catch (err: unknown) {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: `Unable to create private directory: ${dirPath}`,
      cause: err,
    });
  }
}

export async function ensurePrivateFile(filePath: string, initialContent = ""): Promise<void> {
  await ensurePrivateDir(path.dirname(filePath));
  try {
    const handle = await fs.open(filePath, "a", PRIVATE_FILE_MODE);
    try {
      if (initialContent.length > 0) {
        const stat = await handle.stat();
        if (stat.size === 0) {
          await handle.writeFile(initialContent, "utf8");
        }
      }
    } finally {
      await handle.close();
    }
    if (process.platform !== "win32") {
      await fs.chmod(filePath, PRIVATE_FILE_MODE);
    }
  } catch (err: unknown) {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: `Unable to initialize private file: ${filePath}`,
      cause: err,
    });
  }
}

export async function writePrivateFileAtomic(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await ensurePrivateDir(dir);
  const tempFile = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`,
  );

  try {
    const handle = await fs.open(tempFile, "wx", PRIVATE_FILE_MODE);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (process.platform !== "win32") {
      await fs.chmod(tempFile, PRIVATE_FILE_MODE);
    }
    await fs.rename(tempFile, filePath);
  } catch (err: unknown) {
    try {
      await fs.unlink(tempFile);
    } catch {
      // Best-effort cleanup of temp file; primary error is rethrown below.
    }
    throw new BoardError({
      code: "STORAGE_ERROR",
      message: `Unable to write private file: ${filePath}`,
      cause: err,
    });
  }
}

export async function checkPrivatePermissions(targetPath: string): Promise<PermissionCheckResult> {
  try {
    const stat = await fs.lstat(targetPath);
    if (!stat.isFile() && !stat.isDirectory()) {
      return { path: targetPath, exists: true, secure: false, message: "Expected a regular file or directory." };
    }
    if (process.platform === "win32") {
      return {
        path: targetPath,
        exists: true,
        secure: false,
        message: "Current-user-only Windows ACLs could not be verified.",
      };
    }

    const perms = stat.mode & 0o777;
    const modeOctal = `0${perms.toString(8).padStart(3, "0")}`;
    const hasGroupOrOther = (perms & 0o077) !== 0;

    if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
      return { path: targetPath, exists: true, secure: false, message: "The current user does not own this path." };
    }
    if (hasGroupOrOther) {
      return {
        path: targetPath,
        exists: true,
        secure: false,
        modeOctal,
        message: `Permissions ${modeOctal} allow group or other access; expected user-only (0600/0700).`,
      };
    }

    return {
      path: targetPath,
      exists: true,
      secure: true,
      modeOctal,
      message: `User-only permissions verified (${modeOctal}).`,
    };
  } catch (err: unknown) {
    const isMissing =
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      (err as { code?: unknown }).code === "ENOENT";

    if (isMissing) {
      return {
        path: targetPath,
        exists: false,
        secure: false,
        message: "Path does not exist yet.",
      };
    }

    return {
      path: targetPath,
      exists: false,
      secure: false,
      message: "Unable to inspect file permissions.",
    };
  }
}
