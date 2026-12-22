import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

/**
 * Helpers for deterministic, isolated tests using disposable homes (TEST-03).
 */

export interface DisposableHome {
  readonly rootDir: string;
  readonly boardHome: string;
  readonly env: NodeJS.ProcessEnv;
  cleanup(): Promise<void>;
}

export async function createDisposableHome(prefix = "faber-board-test-"): Promise<DisposableHome> {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const boardHome = path.join(rootDir, "board-home");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: rootDir,
    FABER_BOARD_HOME: boardHome,
  };
  // An inherited CODEX_HOME would point registration tests at the developer's real Codex settings.
  delete env["CODEX_HOME"];

  return {
    rootDir,
    boardHome,
    env,
    async cleanup(): Promise<void> {
      // Restore write permissions on any chmod'd subpaths before removing.
      await restoreWritableRecursive(rootDir);
      await fs.rm(rootDir, { recursive: true, force: true });
    },
  };
}

async function restoreWritableRecursive(dir: string): Promise<void> {
  if (process.platform === "win32") {
    return;
  }
  try {
    await fs.chmod(dir, 0o700);
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await restoreWritableRecursive(full);
      } else {
        await fs.chmod(full, 0o600).catch(() => undefined);
      }
    }
  } catch {
    // Best-effort cleanup helper.
  }
}
