import * as fs from "node:fs/promises";
import * as path from "node:path";
import { BoardError } from "../domain/errors.js";
import { PRIVATE_FILE_MODE } from "../config/permissions.js";

/**
 * Cross-platform exclusive file lock using atomic O_CREAT|O_EXCL lockfiles (AC-41).
 * Works on macOS, Linux, and Windows without native addons.
 */

export interface FileLockOptions {
  readonly timeoutMs?: number;
  readonly retryMinMs?: number;
  readonly retryMaxMs?: number;
  readonly staleLockMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_RETRY_MIN_MS = 8;
const DEFAULT_RETRY_MAX_MS = 35;
const DEFAULT_STALE_LOCK_MS = 30_000;

function getErrnoCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function tryBreakStaleLock(lockPath: string, staleLockMs: number): Promise<void> {
  try {
    const stat = await fs.stat(lockPath);
    if (Date.now() - stat.mtimeMs > staleLockMs) {
      await fs.unlink(lockPath);
    }
  } catch {
    // Another process may have already removed the lock; next open attempt will decide.
  }
}

export async function withFileLock<T>(
  targetPath: string,
  fn: () => Promise<T>,
  options: FileLockOptions = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryMinMs = options.retryMinMs ?? DEFAULT_RETRY_MIN_MS;
  const retryMaxMs = options.retryMaxMs ?? DEFAULT_RETRY_MAX_MS;
  const staleLockMs = options.staleLockMs ?? DEFAULT_STALE_LOCK_MS;

  const lockPath = `${path.resolve(targetPath)}.lock`;
  const deadline = Date.now() + timeoutMs;

  let lockAcquired = false;

  while (!lockAcquired) {
    try {
      const handle = await fs.open(lockPath, "wx", PRIVATE_FILE_MODE);
      try {
        await handle.writeFile(`${process.pid}:${Date.now()}\n`, "utf8");
      } finally {
        await handle.close();
      }
      lockAcquired = true;
    } catch (err: unknown) {
      const code = getErrnoCode(err);
      if (code === "EEXIST") {
        await tryBreakStaleLock(lockPath, staleLockMs);
        if (Date.now() >= deadline) {
          throw new BoardError({
            code: "AUDIT_LOCK_TIMEOUT",
            message: `Timed out waiting for audit lock after ${timeoutMs}ms.`,
            cause: err,
          });
        }
        const jitter = retryMinMs + Math.floor(Math.random() * (retryMaxMs - retryMinMs + 1));
        await sleep(jitter);
        continue;
      }

      // Immediate failure for permission, read-only filesystem, or missing parent errors.
      throw new BoardError({
        code: "AUDIT_UNAVAILABLE",
        message: `Unable to acquire lock for ${path.basename(targetPath)}.`,
        cause: err,
      });
    }
  }

  try {
    return await fn();
  } finally {
    try {
      await fs.unlink(lockPath);
    } catch {
      // Best-effort unlock cleanup.
    }
  }
}
