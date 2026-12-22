import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { BoardError } from "../domain/errors.js";

/**
 * Careful reads and writes of files that belong to the user or another tool, such as
 * MCP client settings and agent instruction files.
 */

/** The file's text, or null when it does not exist. Text that would not survive a rewrite is refused. */
export async function readSharedFile(file: string): Promise<string | null> {
  let bytes: Buffer;
  try {
    if (!(await fs.lstat(file)).isFile()) {
      throw new BoardError({ code: "CONFIG_INVALID", message: `Not a regular file: ${file}. It was left unchanged.` });
    }
    bytes = await fs.readFile(file);
  } catch (err: unknown) {
    if (err instanceof BoardError) throw err;
    if ((err as { code?: unknown }).code === "ENOENT") return null;
    throw new BoardError({ code: "STORAGE_ERROR", message: `Cannot read ${file}.`, cause: err });
  }
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new BoardError({ code: "CONFIG_INVALID", message: `${file} is not valid UTF-8 text. It was left unchanged.` });
  }
  return text;
}

/**
 * Replace the file in one step, only while it still holds `expected`. File systems offer no
 * conditional replace, so a save by another program between the last read and the rename is lost.
 */
export async function writeSharedFile(file: string, content: string, expected: string | null, newFileMode = 0o600): Promise<void> {
  const tmp = `${file}.faber-board-${randomUUID()}.tmp`;
  try {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const mode = expected === null ? newFileMode : (await fs.lstat(file)).mode & 0o777;
    await fs.writeFile(tmp, content, { mode, flag: "wx" });
    // The umask applies to the new file, but an existing file keeps its exact mode.
    if (expected !== null) await fs.chmod(tmp, mode);
    if (await readSharedFile(file) !== expected) {
      throw new BoardError({ code: "CONFLICT", message: `${file} changed while Board was updating it, and was left as it is. Try again.` });
    }
    await fs.rename(tmp, file);
  } catch (err: unknown) {
    if (err instanceof BoardError) throw err;
    throw new BoardError({ code: "STORAGE_ERROR", message: `Cannot write ${file}. It was left unchanged.`, cause: err });
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}
