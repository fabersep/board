import * as os from "node:os";
import * as path from "node:path";
import { BoardError } from "../domain/errors.js";

/**
 * Centralized per-user path resolution (ARCH-04, SEC-06, AC-113, AC-117).
 * Never stores board data, credentials, or audit logs inside a git repository.
 */

export interface BoardPaths {
  readonly configDir: string;
  readonly dataDir: string;
  readonly stateDir: string;
  readonly credentialsDir: string;
  readonly configFile: string;
  readonly defaultDatabaseFile: string;
  readonly auditLogFile: string;
}

export interface PathResolverOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly homedir?: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value == null) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveBoardPaths(options: PathResolverOptions = {}): BoardPaths {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;

  const explicitHome = nonEmpty(env["FABER_BOARD_HOME"]);
  if (explicitHome !== undefined) {
    const root = path.resolve(explicitHome);
    const configDir = path.join(root, "config");
    const dataDir = path.join(root, "data");
    const stateDir = path.join(root, "state");
    const credentialsDir = path.join(root, "credentials");
    return {
      configDir,
      dataDir,
      stateDir,
      credentialsDir,
      configFile: path.join(configDir, "config.json"),
      defaultDatabaseFile: path.join(dataDir, "board.sqlite"),
      auditLogFile: path.join(stateDir, "audit.jsonl"),
    };
  }

  const home =
    nonEmpty(options.homedir) ??
    nonEmpty(env["HOME"]) ??
    nonEmpty(env["USERPROFILE"]) ??
    os.homedir();

  if (platform === "win32") {
    const appData = nonEmpty(env["APPDATA"]) ?? path.join(home, "AppData", "Roaming");
    const localAppData = nonEmpty(env["LOCALAPPDATA"]) ?? path.join(home, "AppData", "Local");
    const configDir = path.resolve(appData, "faber-board");
    const dataDir = path.resolve(localAppData, "faber-board", "data");
    const stateDir = path.resolve(localAppData, "faber-board", "state");
    const credentialsDir = path.resolve(localAppData, "faber-board", "credentials");
    return {
      configDir,
      dataDir,
      stateDir,
      credentialsDir,
      configFile: path.join(configDir, "config.json"),
      defaultDatabaseFile: path.join(dataDir, "board.sqlite"),
      auditLogFile: path.join(stateDir, "audit.jsonl"),
    };
  }

  const xdgConfig = nonEmpty(env["XDG_CONFIG_HOME"]) ?? path.join(home, ".config");
  const xdgData = nonEmpty(env["XDG_DATA_HOME"]) ?? path.join(home, ".local", "share");
  const xdgState = nonEmpty(env["XDG_STATE_HOME"]) ?? path.join(home, ".local", "state");

  const configDir = path.resolve(xdgConfig, "faber-board");
  const dataDir = path.resolve(xdgData, "faber-board");
  const stateDir = path.resolve(xdgState, "faber-board");
  const credentialsDir = path.resolve(configDir, "credentials");

  return {
    configDir,
    dataDir,
    stateDir,
    credentialsDir,
    configFile: path.join(configDir, "config.json"),
    defaultDatabaseFile: path.join(dataDir, "board.sqlite"),
    auditLogFile: path.join(stateDir, "audit.jsonl"),
  };
}

/**
 * Resolve a child path and verify it remains strictly within the allowed root (SEC-06).
 */
export function resolveContainedPath(rootDir: string, relativeTarget: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativeTarget);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new BoardError({
      code: "PERMISSION_ERROR",
      message: "Target path escapes the allowed private storage root.",
    });
  }
  return resolvedTarget;
}
