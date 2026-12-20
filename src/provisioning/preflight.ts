import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { BoardError } from "../domain/errors.js";

/**
 * Read-only preflight checks plus the private-storage proof required before any
 * account is created (FR-12, AC-95, AC-129).
 */

export async function isLoopbackPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** The nearest existing ancestor must be writable, without creating anything. */
export async function assertStorageWritable(target: string): Promise<void> {
  let current = path.resolve(target);
  for (;;) {
    if (await pathExists(current)) {
      try {
        await fs.access(current, fs.constants.W_OK);
        return;
      } catch (err: unknown) {
        throw new BoardError({
          code: "PERMISSION_ERROR",
          message: `Private storage is not writable: ${current}. Nothing was created.`,
          cause: err,
        });
      }
    }
    const parent = path.dirname(current);
    if (parent === current) {
      throw new BoardError({ code: "PERMISSION_ERROR", message: `No writable storage location for ${target}.` });
    }
    current = parent;
  }
}

/**
 * Prove that a file written in `dir` is readable by the current user only. On
 * platforms where Board cannot verify this yet, refuse instead of guessing.
 */
export async function verifyUserOnlyFile(file: string): Promise<void> {
  if (process.platform === "win32") {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: "Board cannot yet verify user-only file access on Windows, so it will not create an account.",
    });
  }
  const stat = await fs.stat(file);
  if ((stat.mode & 0o077) !== 0) {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: `Credentials file ${file} is accessible to other users (mode ${(stat.mode & 0o777).toString(8)}). No account was created.`,
    });
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: `Credentials file ${file} is not owned by the current user. No account was created.`,
    });
  }
}
