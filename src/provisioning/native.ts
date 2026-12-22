import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import * as crypto from "node:crypto";
import { createReadStream, createWriteStream, constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import { shippedQualification, VIKUNJA_RELEASE, type NativeArtifact } from "./plans.js";
import { isLoopbackPortFree, pathExists } from "./preflight.js";
import { answerPasswordPrompts } from "./pty.js";
import type {
  IdentityStatus,
  InstallPlanDetails,
  ManagedIdentity,
  MethodPreflight,
  MethodQualification,
  ProvisioningContext,
  ProvisioningMethod,
  StorageLocations,
} from "./types.js";

/**
 * Native Vikunja installation without Docker (FR-12, AC-114 – AC-119, AC-127, AC-128).
 *
 * - Downloads the pinned official archive for this OS and architecture and verifies
 *   its SHA-256 before anything is extracted; the extracted executable is verified
 *   again before every launch. A mismatch stops without running it (AC-115).
 * - Installs into the profile's private instance directory with its own config,
 *   SQLite database, attachments and logs. Runs as the current user: no Docker,
 *   administrator rights, system services or login hooks.
 * - The first account is created over a local pseudo-terminal, so the password is
 *   never passed in process arguments or printed.
 * - The service runs detached in its own session and keeps running after setup
 *   exits (AC-128). Board never restarts it automatically.
 * - The managed process is identified by executable, private config and process
 *   start time, plus an endpoint check; a PID or port alone is never trusted (AC-127).
 */

const execFileAsync = promisify(execFile);

const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 120_000;
const ACCOUNT_TIMEOUT_MS = 60_000;
const START_SETTLE_MS = 750;
const ENDPOINT_CHECK_MS = 5_000;

/** System tools the native method relies on. All ship with macOS. */
const DARWIN_TOOLS = ["/bin/sh", "/bin/cat", "/usr/bin/script", "/usr/bin/unzip", "/bin/ps", "/usr/sbin/lsof"] as const;

export type ArchiveDownloader = (url: string, destination: string) => Promise<void>;

/** Operating-system probes the method relies on; tests replace them to simulate a slow start. */
export interface NativeSystem {
  readonly readProcessInfo: (pid: number) => Promise<ProcessInfo | null>;
  readonly loopbackListenerPid: (port: number) => Promise<number | null>;
  readonly spawnService: (command: string, args: readonly string[], options: SpawnOptions) => Pick<ChildProcess, "pid" | "unref" | "exitCode" | "signalCode">;
  readonly settleMs: number;
}

export interface NativeMethodOptions {
  /** Replaces the process probes and the launcher (tests only). */
  readonly system?: Partial<NativeSystem>;
  /** Replaces the HTTPS download (tests copy a cached archive). The digest is always checked. */
  readonly download?: ArchiveDownloader;
  /** Pinned artifacts by `<platform>-<arch>`; defaults to the shipped plan. */
  readonly artifacts?: Readonly<Record<string, NativeArtifact>>;
}

interface InstanceFiles {
  readonly binDir: string;
  readonly binary: string;
  readonly config: string;
  readonly dataDir: string;
  readonly database: string;
  readonly filesDir: string;
  readonly logsDir: string;
  readonly serviceLog: string;
  readonly downloadDir: string;
}

export interface ProcessInfo {
  readonly startedAt: string;
  readonly command: string;
}

async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

async function defaultDownload(url: string, destination: string): Promise<void> {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok || res.body === null) {
    throw new BoardError({ code: "PROVIDER_ERROR", message: `Download of ${url} failed with HTTP ${res.status}.` });
  }
  await pipeline(Readable.fromWeb(res.body), createWriteStream(destination, { mode: 0o600 }));
}

/** Environment for Vikunja commands: no inherited VIKUNJA_* overrides, so only the private config applies. */
function isolatedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith("VIKUNJA_")) env[key] = value;
  }
  return env;
}

/** Start time and full command line of a live process, or null when it does not exist. */
export async function readProcessInfo(pid: number): Promise<ProcessInfo | null> {
  try {
    const env = { ...process.env, LC_ALL: "C", TZ: "UTC" };
    const [start, cmd] = await Promise.all([
      execFileAsync("/bin/ps", ["-p", String(pid), "-o", "lstart="], { env, timeout: 5_000 }),
      execFileAsync("/bin/ps", ["-p", String(pid), "-o", "command="], { env, timeout: 5_000 }),
    ]);
    const startedAt = start.stdout.trim();
    const command = cmd.stdout.trim();
    return startedAt.length > 0 && command.length > 0 ? { startedAt, command } : null;
  } catch {
    // ps exits non-zero when the process does not exist.
    return null;
  }
}

async function loopbackListenerPid(port: number): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpn"], { timeout: 5_000 });
    const lines = stdout.trim().split("\n").filter((line) => !line.startsWith("f"));
    const [processLine, address] = lines;
    if (lines.length === 2 && processLine !== undefined && /^p[1-9][0-9]*$/.test(processLine) && address === `n127.0.0.1:${port}`) {
      return Number(processLine.slice(1));
    }
  } catch {
    // A missing or unreadable listener cannot establish ownership.
  }
  return null;
}

function runsInstance(info: ProcessInfo | null, files: InstanceFiles): boolean {
  return info?.command === `${files.binary} --config ${files.config} web`;
}

function quoteYaml(value: string): string {
  return JSON.stringify(value);
}

export class NativeVikunjaMethod implements ProvisioningMethod {
  public readonly mode = "install-native" as const;
  public readonly displayName = "Native Vikunja executable (no Docker)";
  private readonly download: ArchiveDownloader;
  private readonly artifacts: Readonly<Record<string, NativeArtifact>>;
  private readonly system: NativeSystem;

  public constructor(options: NativeMethodOptions = {}) {
    this.system = { readProcessInfo, loopbackListenerPid, spawnService: spawn, settleMs: START_SETTLE_MS, ...options.system };
    this.download = options.download ?? defaultDownload;
    this.artifacts = options.artifacts ?? VIKUNJA_RELEASE.native;
  }

  public qualification(platform: string): MethodQualification {
    const shipped = shippedQualification(this.mode, platform);
    const artifact = this.artifacts[platform];
    if (shipped.qualified && (artifact?.binarySha256 === undefined || !platform.startsWith("darwin-"))) {
      return { ...shipped, qualified: false, reason: `${this.mode} has no fully pinned executable for ${platform}.` };
    }
    return shipped;
  }

  private artifact(platform: string): NativeArtifact {
    const artifact = this.artifacts[platform];
    if (artifact === undefined || artifact.binarySha256 === undefined) {
      throw new BoardError({
        code: "UNSUPPORTED_OPERATION",
        message: `No pinned native Vikunja executable for ${platform}.`,
      });
    }
    return artifact;
  }

  private files(ctx: ProvisioningContext): InstanceFiles {
    const binDir = path.join(ctx.instanceDir, "bin");
    const dataDir = path.join(ctx.instanceDir, "data");
    const logsDir = path.join(ctx.instanceDir, "logs");
    return {
      binDir,
      binary: path.join(binDir, this.artifact(ctx.platform).binary),
      config: path.join(ctx.instanceDir, "config.yml"),
      dataDir,
      database: path.join(dataDir, "vikunja.db"),
      filesDir: path.join(ctx.instanceDir, "files"),
      logsDir,
      serviceLog: path.join(logsDir, "service.log"),
      downloadDir: path.join(ctx.instanceDir, "download"),
    };
  }

  public async preflight(ctx: ProvisioningContext): Promise<MethodPreflight> {
    if (this.artifacts[ctx.platform]?.binarySha256 === undefined) {
      return { available: false, reason: `no pinned native executable for ${ctx.platform}` };
    }
    if (process.platform !== "darwin") {
      return { available: false, reason: `native setup is not qualified on ${process.platform}` };
    }
    if (typeof process.getuid === "function" && process.getuid() === 0) {
      return { available: false, reason: "run setup as your own user, not as root" };
    }
    for (const tool of DARWIN_TOOLS) {
      try {
        await fs.access(tool, fsConstants.X_OK);
      } catch {
        return { available: false, reason: `required system tool ${tool} is missing` };
      }
    }
    return { available: true };
  }

  public describe(ctx: ProvisioningContext): InstallPlanDetails {
    const artifact = this.artifact(ctx.platform);
    const f = this.files(ctx);
    return {
      upstream: VIKUNJA_RELEASE.upstream,
      version: VIKUNJA_RELEASE.version,
      artifact: `${artifact.asset} (sha256 ${artifact.sha256})`,
      licenseName: VIKUNJA_RELEASE.licenseName,
      licenseUrl: VIKUNJA_RELEASE.licenseUrl,
      downloads: [artifact.url],
      services: ["vikunja web (background process of the current user; no Docker, administrator rights or login items)"],
      storage: [`executable ${f.binary}`, `config ${f.config}`, `database ${f.database}`, `attachments ${f.filesDir}`, `logs ${f.logsDir}`],
      networkExposure: "127.0.0.1 only",
      stopProcedure:
        "run `faber-board doctor`, which shows the verified process ID of the managed service, then `kill <that process ID>`",
      startProcedure: `repeat \`faber-board init --provider vikunja --install native --profile ${ctx.profileName}\``,
    };
  }

  /** Verify the installed executable against its pinned digest. Never run it otherwise. */
  private async verifyBinary(ctx: ProvisioningContext): Promise<string> {
    const f = this.files(ctx);
    const expected = this.artifact(ctx.platform).binarySha256;
    let actual: string;
    try {
      actual = await sha256File(f.binary);
    } catch (err: unknown) {
      throw new BoardError({
        code: "STORAGE_ERROR",
        message: `The managed Vikunja executable ${f.binary} cannot be read. It was not run.`,
        cause: err,
      });
    }
    if (actual !== expected) {
      throw new BoardError({
        code: "PERMISSION_ERROR",
        message: `The managed Vikunja executable ${f.binary} does not match its pinned SHA-256. It was not run.`,
      });
    }
    return f.binary;
  }

  private async runVikunja(ctx: ProvisioningContext, args: readonly string[]): Promise<void> {
    const binary = await this.verifyBinary(ctx);
    const f = this.files(ctx);
    try {
      await execFileAsync(binary, ["--config", f.config, ...args], {
        cwd: ctx.instanceDir,
        env: isolatedEnv(),
        timeout: COMMAND_TIMEOUT_MS,
      });
    } catch (err: unknown) {
      throw new BoardError({
        code: "PROVIDER_ERROR",
        message: `Vikunja \`${args.join(" ")}\` failed (${getErrorMessage(err).split("\n")[0] ?? "error"}).`,
        cause: err,
      });
    }
  }

  public async prepare(ctx: ProvisioningContext): Promise<void> {
    const artifact = this.artifact(ctx.platform);
    const f = this.files(ctx);
    for (const dir of [ctx.instanceDir, f.binDir, f.dataDir, f.filesDir, f.logsDir]) {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.chmod(dir, 0o700);
    }

    const installed = (await pathExists(f.binary)) && (await sha256File(f.binary)) === artifact.binarySha256;
    if (!installed) {
      await fs.rm(f.downloadDir, { recursive: true, force: true });
      await fs.mkdir(f.downloadDir, { mode: 0o700 });
      const archive = path.join(f.downloadDir, artifact.asset);
      try {
        await this.download(artifact.url, archive);
        const digest = await sha256File(archive);
        if (digest !== artifact.sha256) {
          throw new BoardError({
            code: "PERMISSION_ERROR",
            message: `Downloaded archive ${artifact.asset} failed SHA-256 verification (expected ${artifact.sha256}, got ${digest}). Nothing was extracted or run.`,
          });
        }
        // Extract only the executable and its license, by exact name (no path traversal).
        await fs.rm(f.binary, { force: true });
        await execFileAsync("/usr/bin/unzip", ["-q", "-o", archive, artifact.binary, "LICENSE", "-d", f.binDir], {
          timeout: COMMAND_TIMEOUT_MS,
        });
        await fs.chmod(f.binary, 0o700);
      } finally {
        await fs.rm(f.downloadDir, { recursive: true, force: true });
      }
      await this.verifyBinary(ctx);
    }

    if (!(await pathExists(f.config))) {
      await this.writeConfig(ctx, f);
    }
    await this.runVikunja(ctx, ["migrate"]);
  }

  private async writeConfig(ctx: ProvisioningContext, f: InstanceFiles): Promise<void> {
    const lines = [
      "# Managed by faber-board. Private to the current user; loopback only.",
      "service:",
      `  secret: ${quoteYaml(crypto.randomBytes(32).toString("hex"))}`,
      `  interface: ${quoteYaml(`127.0.0.1:${ctx.port}`)}`,
      `  publicurl: ${quoteYaml(ctx.baseUrl)}`,
      `  rootpath: ${quoteYaml(f.dataDir)}`,
      "  enableregistration: false",
      "database:",
      '  type: "sqlite"',
      `  path: ${quoteYaml(f.database)}`,
      "files:",
      `  basepath: ${quoteYaml(f.filesDir)}`,
      "log:",
      `  path: ${quoteYaml(f.logsDir)}`,
      '  standard: "off"',
      '  http: "off"',
      '  database: "off"',
      '  events: "off"',
      "",
    ];
    const tmp = `${f.config}.${process.pid}.tmp`;
    await fs.writeFile(tmp, lines.join("\n"), { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, f.config);
  }

  public async createFirstAccount(ctx: ProvisioningContext, loginFile: string): Promise<void> {
    const login = JSON.parse(await fs.readFile(loginFile, "utf8")) as { username?: unknown; password?: unknown };
    if (typeof login.username !== "string" || typeof login.password !== "string") {
      throw new BoardError({ code: "CONFIG_INVALID", message: `Initial credentials file ${loginFile} is incomplete.` });
    }
    const binary = await this.verifyBinary(ctx);
    const f = this.files(ctx);
    const args = ["--config", f.config, "user", "create", "-u", login.username, "-e", `${login.username}@localhost.invalid`];
    await answerPasswordPrompts(binary, args, login.password, { cwd: ctx.instanceDir, env: isolatedEnv(), timeoutMs: ACCOUNT_TIMEOUT_MS });
  }

  public async start(ctx: ProvisioningContext, onStarted?: (identity: ManagedIdentity) => Promise<void>): Promise<ManagedIdentity> {
    const binary = await this.verifyBinary(ctx);
    const f = this.files(ctx);
    const { system } = this;
    const log = await fs.open(f.serviceLog, "a", 0o600);
    let identity: ManagedIdentity | null = null;
    try {
      const child = system.spawnService(binary, ["--config", f.config, "web"], {
        cwd: ctx.instanceDir,
        env: isolatedEnv(),
        // Own session and process group: closing the terminal does not stop it (AC-128).
        detached: true,
        stdio: ["ignore", log.fd, log.fd],
      });
      const pid = child.pid;
      child.unref();
      const deadline = Date.now() + system.settleMs;
      // Record the identity as soon as the process can be read, before waiting for readiness (AC-263).
      while (pid !== undefined && identity === null) {
        // Checked before the read, so the last read never starts before the settle time ends.
        const lastRead = Date.now() >= deadline;
        const info = await system.readProcessInfo(pid);
        if (info !== null) identity = { kind: "process", ref: binary, startedAt: info.startedAt, configPath: f.config, pid };
        else if (lastRead) break;
        else await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (identity !== null) await onStarted?.(identity);
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, deadline - Date.now())));
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new BoardError({
          code: "PROVIDER_ERROR",
          message: `The native Vikunja service exited during startup. See ${f.serviceLog}.`,
        });
      }
    } finally {
      await log.close();
    }
    if (identity === null) {
      throw new BoardError({ code: "PROVIDER_ERROR", message: `The native Vikunja service did not start. See ${f.serviceLog}.` });
    }
    return identity;
  }

  public async identify(ctx: ProvisioningContext, recorded: ManagedIdentity | null): Promise<IdentityStatus> {
    const f = this.files(ctx);
    if (!(await pathExists(f.config))) return { state: "absent" };
    if (recorded === null) {
      if (await isLoopbackPortFree(ctx.port)) return { state: "owned-stopped" };
      const pid = await this.system.loopbackListenerPid(ctx.port);
      const info = pid === null ? null : await this.system.readProcessInfo(pid);
      if (pid !== null && info !== null && runsInstance(info, f)) {
        // Lost identity after a slow first start: adopt only a listener that runs this profile's
        // executable and configuration and answers as the pinned Vikunja on this profile's port (AC-264).
        // The listener is read again after the answer, so both come from the same process.
        if (await answersAsVikunja(ctx.baseUrl) && await this.system.loopbackListenerPid(ctx.port) === pid) {
          return { state: "owned-running", identity: { kind: "process", ref: f.binary, startedAt: info.startedAt, configPath: f.config, pid } };
        }
        return { state: "ambiguous", reason: `process ${pid} runs the managed executable and config but does not answer as Vikunja ${VIKUNJA_RELEASE.version} at ${ctx.baseUrl}. Wait for it to finish starting and repeat setup, or verify it locally and stop it by PID` };
      }
      return { state: "ambiguous", reason: "the loopback port is occupied and there is no recorded process identity" };
    }
    if (recorded.kind !== "process" || recorded.pid === undefined || recorded.ref !== f.binary || recorded.configPath !== f.config) {
      return { state: "ambiguous", reason: "the recorded identity does not describe this profile's native install" };
    }
    const info = await this.system.readProcessInfo(recorded.pid);
    // The recorded process is gone, or its PID now belongs to an unrelated program.
    if (info === null || !runsInstance(info, f)) {
      return { state: "owned-stopped" };
    }
    if (info.startedAt !== recorded.startedAt) {
      return { state: "ambiguous", reason: `process ${recorded.pid} runs the managed files but its start time differs from the record` };
    }
    if (await this.system.loopbackListenerPid(ctx.port) !== recorded.pid || !(await answersAsVikunja(ctx.baseUrl))) {
      return { state: "ambiguous", reason: `the managed process does not answer as Vikunja ${VIKUNJA_RELEASE.version} at ${ctx.baseUrl}` };
    }
    return { state: "owned-running", identity: recorded };
  }

  public storage(ctx: ProvisioningContext): StorageLocations {
    const f = this.files(ctx);
    return { database: f.database, attachments: f.filesDir };
  }
}

async function answersAsVikunja(baseUrl: string): Promise<boolean> {
  const deadline = Date.now() + ENDPOINT_CHECK_MS;
  for (;;) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/info`, { signal: AbortSignal.timeout(2_000), redirect: "error" });
      if (res.ok) {
        const body = (await res.json()) as { version?: unknown };
        return body.version === VIKUNJA_RELEASE.version;
      }
    } catch {
      // not answering yet
    }
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
