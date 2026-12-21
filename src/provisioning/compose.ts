import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { promisify } from "node:util";
import { BoardError, getErrorMessage } from "../domain/errors.js";
import { shippedQualification, VIKUNJA_RELEASE } from "./plans.js";
import { pathExists } from "./preflight.js";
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
 * Local Vikunja through Docker Compose (FR-12, AC-93, AC-94, AC-98, AC-107).
 *
 * - Requires a running local container engine with Compose. Remote engines (TCP,
 *   SSH or any non-socket endpoint) are refused. Board never installs Docker.
 * - Runs only the pinned image digest; the engine verifies its content digest on
 *   pull, and Compose never pulls by tag (`pull_policy: never`).
 * - Each profile gets its own Compose project. Database and attachments live in the
 *   profile's private instance directory; the container runs as the current user,
 *   so no root-owned files appear there.
 * - The only published port is bound to 127.0.0.1. No restart policy: the stack
 *   is never restarted automatically.
 * - Ownership is proven by a random instance label kept in the private instance
 *   directory. A same-named project, container or network without that label is
 *   never stopped, started, reused or removed.
 */

const execFileAsync = promisify(execFile);

const OWNER_LABEL = "dev.fabersep.board.instance";
const SERVICE = "vikunja";
const IMAGE_PORT = 3456;
const COMMAND_TIMEOUT_MS = 120_000;
const PULL_TIMEOUT_MS = 15 * 60 * 1000;
const ACCOUNT_TIMEOUT_MS = 120_000;
const ENDPOINT_CHECK_MS = 5_000;

export interface ComposeMethodOptions {
  /** Environment for `docker` commands (tests point it at an isolated Docker config). */
  readonly env?: NodeJS.ProcessEnv;
  /** Docker CLI executable; defaults to `docker` on PATH. */
  readonly docker?: string;
  readonly image?: string;
}

interface InstanceFiles {
  readonly compose: string;
  readonly envFile: string;
  readonly instanceId: string;
  readonly dataDir: string;
  readonly database: string;
  readonly filesDir: string;
}

interface ContainerState {
  readonly id: string;
  readonly owner: string | undefined;
  readonly running: boolean;
  readonly startedAt: string;
}

/** Compose project names allow lowercase letters, digits, dashes and underscores. */
export function composeProjectName(profileName: string): string {
  return `faber-board-${profileName.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`;
}

/** A Docker endpoint is local only when it is a Unix socket or a Windows named pipe. */
export function isLocalDockerEndpoint(endpoint: string): boolean {
  return endpoint.startsWith("unix://") || endpoint.startsWith("npipe://");
}

function digestOf(image: string): string {
  const at = image.indexOf("@");
  return at === -1 ? "" : image.slice(at + 1);
}

export class ComposeVikunjaMethod implements ProvisioningMethod {
  public readonly mode = "install-compose" as const;
  public readonly displayName = "Vikunja with Docker Compose (local engine)";
  private readonly env: NodeJS.ProcessEnv;
  private readonly docker: string;
  private readonly image: string;

  public constructor(options: ComposeMethodOptions = {}) {
    this.env = options.env ?? process.env;
    this.docker = options.docker ?? "docker";
    this.image = options.image ?? VIKUNJA_RELEASE.composeImage;
  }

  public qualification(platform: string): MethodQualification {
    return shippedQualification(this.mode, platform);
  }

  private files(ctx: ProvisioningContext): InstanceFiles {
    const dataDir = path.join(ctx.instanceDir, "data");
    return {
      compose: path.join(ctx.instanceDir, "compose.yml"),
      envFile: path.join(ctx.instanceDir, "vikunja.env"),
      instanceId: path.join(ctx.instanceDir, "instance-id"),
      dataDir,
      database: path.join(dataDir, "vikunja.db"),
      filesDir: path.join(ctx.instanceDir, "files"),
    };
  }

  private async run(args: readonly string[], timeout = COMMAND_TIMEOUT_MS, cwd?: string): Promise<string> {
    const { stdout } = await execFileAsync(this.docker, args, {
      env: this.env,
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      ...(cwd !== undefined ? { cwd } : {}),
    });
    return stdout.trim();
  }

  private compose(ctx: ProvisioningContext, args: readonly string[]): readonly string[] {
    return ["compose", "--project-name", composeProjectName(ctx.profileName), "--file", this.files(ctx).compose, ...args];
  }

  /** The engine endpoint in use, honoring DOCKER_HOST and DOCKER_CONTEXT. */
  private async endpoint(): Promise<string> {
    const host = this.env["DOCKER_HOST"];
    if (host !== undefined && host.length > 0) return host;
    return this.run(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], 15_000);
  }

  /** Read-only engine checks shared by preflight and identity verification. */
  private async engineProblem(): Promise<string | null> {
    try {
      // Client-only checks first: nothing below contacts an engine until it is known to be local.
      await this.run(["--version"], 15_000);
    } catch {
      return "the Docker CLI is not installed; Board does not install it";
    }
    let endpoint: string;
    try {
      endpoint = await this.endpoint();
    } catch (err: unknown) {
      return `the active Docker context cannot be read (${getErrorMessage(err).split("\n")[0] ?? "error"})`;
    }
    if (!isLocalDockerEndpoint(endpoint)) {
      return `the active Docker context targets another machine (${endpoint.split("://")[0] ?? "remote"} endpoint); Board provisions only on a local engine`;
    }
    try {
      await this.run(["compose", "version", "--short"], 15_000);
    } catch {
      return "Docker Compose is not available";
    }
    try {
      const os = await this.run(["info", "--format", "{{.OSType}}"], 30_000);
      if (os !== "linux") return `the local engine runs ${os} containers; Linux containers are required`;
    } catch {
      return "the local container engine is not running";
    }
    return null;
  }

  private async projectResources(ctx: ProvisioningContext): Promise<string[]> {
    const filter = `label=com.docker.compose.project=${composeProjectName(ctx.profileName)}`;
    const [containers, networks, volumes] = await Promise.all([
      this.run(["ps", "-a", "-q", "--filter", filter]),
      this.run(["network", "ls", "-q", "--filter", filter]),
      this.run(["volume", "ls", "-q", "--filter", filter]),
    ]);
    return [containers, networks, volumes].flatMap((out) => out.split("\n").filter((line) => line.length > 0));
  }

  public async preflight(ctx: ProvisioningContext): Promise<MethodPreflight> {
    const problem = await this.engineProblem();
    if (problem !== null) return { available: false, reason: problem };
    // A fresh install must not take over a same-named Compose project (AC-107).
    if (!(await pathExists(this.files(ctx).instanceId))) {
      const existing = await this.projectResources(ctx);
      if (existing.length > 0) {
        return {
          available: false,
          reason: `a Docker Compose project named ${composeProjectName(ctx.profileName)} already exists and was not created by this setup; it was left untouched (choose another --profile)`,
        };
      }
    }
    return { available: true };
  }

  public describe(ctx: ProvisioningContext): InstallPlanDetails {
    const f = this.files(ctx);
    const project = composeProjectName(ctx.profileName);
    return {
      upstream: VIKUNJA_RELEASE.upstream,
      version: VIKUNJA_RELEASE.version,
      artifact: this.image,
      licenseName: VIKUNJA_RELEASE.licenseName,
      licenseUrl: VIKUNJA_RELEASE.licenseUrl,
      downloads: [this.image],
      services: [`container ${project}-${SERVICE}-1 (Compose project ${project}, runs as the current user, no restart policy)`],
      storage: [`Compose file ${f.compose}`, `database ${f.database}`, `attachments ${f.filesDir}`],
      networkExposure: "127.0.0.1 only (single published port)",
      stopProcedure: `docker compose --project-name ${project} --file ${f.compose} stop`,
      startProcedure: `repeat \`faber-board init --provider vikunja --install compose --profile ${ctx.profileName}\``,
    };
  }

  private async ensureImage(): Promise<void> {
    const expected = digestOf(this.image);
    if (expected.length === 0) {
      throw new BoardError({ code: "CONFIG_INVALID", message: "The Vikunja image is not pinned by digest. Nothing was pulled." });
    }
    const repoDigests = async (): Promise<string | null> => {
      try {
        return await this.run(["image", "inspect", "--format", "{{json .RepoDigests}}", this.image]);
      } catch {
        return null;
      }
    };
    let digests = await repoDigests();
    if (digests === null) {
      try {
        await this.run(["pull", "--quiet", this.image], PULL_TIMEOUT_MS);
      } catch (err: unknown) {
        throw new BoardError({
          code: "PROVIDER_ERROR",
          message: `Pulling ${this.image} failed (${getErrorMessage(err).split("\n")[0] ?? "error"}). Nothing was started.`,
          cause: err,
        });
      }
      digests = await repoDigests();
    }
    if (digests === null || !digests.includes(expected)) {
      throw new BoardError({
        code: "PERMISSION_ERROR",
        message: `The local Vikunja image does not match the pinned digest ${expected}. Nothing was started.`,
      });
    }
  }

  private composeFile(ctx: ProvisioningContext, instanceId: string): string {
    const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
    const gid = typeof process.getgid === "function" ? process.getgid() : 1000;
    return [
      "# Managed by faber-board. Private to the current user; loopback only.",
      `name: ${composeProjectName(ctx.profileName)}`,
      "services:",
      `  ${SERVICE}:`,
      `    image: ${JSON.stringify(this.image)}`,
      "    pull_policy: never",
      '    restart: "no"',
      `    user: "${uid}:${gid}"`,
      "    env_file: [vikunja.env]",
      "    ports:",
      `      - "127.0.0.1:${ctx.port}:${IMAGE_PORT}"`,
      "    volumes:",
      '      - "./data:/db"',
      '      - "./files:/app/vikunja/files"',
      "    labels:",
      `      ${OWNER_LABEL}: ${JSON.stringify(instanceId)}`,
      "networks:",
      "  default:",
      "    labels:",
      `      ${OWNER_LABEL}: ${JSON.stringify(instanceId)}`,
      "",
    ].join("\n");
  }

  private envFile(ctx: ProvisioningContext): string {
    return [
      `VIKUNJA_SERVICE_SECRET=${crypto.randomBytes(32).toString("hex")}`,
      `VIKUNJA_SERVICE_PUBLICURL=${ctx.baseUrl}/`,
      "VIKUNJA_SERVICE_ENABLEREGISTRATION=false",
      "VIKUNJA_DATABASE_TYPE=sqlite",
      "VIKUNJA_DATABASE_PATH=/db/vikunja.db",
      "VIKUNJA_FILES_BASEPATH=/app/vikunja/files",
      "",
    ].join("\n");
  }

  private async writePrivate(file: string, content: string): Promise<void> {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, content, { mode: 0o600, flag: "wx" });
    await fs.rename(tmp, file);
  }

  private async composeRun(ctx: ProvisioningContext, args: readonly string[], timeout = COMMAND_TIMEOUT_MS): Promise<void> {
    try {
      await this.run(this.compose(ctx, args), timeout, ctx.instanceDir);
    } catch (err: unknown) {
      throw new BoardError({
        code: "PROVIDER_ERROR",
        message: `\`docker compose ${args.join(" ")}\` failed (${getErrorMessage(err).split("\n")[0] ?? "error"}).`,
        cause: err,
      });
    }
  }

  public async prepare(ctx: ProvisioningContext): Promise<void> {
    const f = this.files(ctx);
    for (const dir of [ctx.instanceDir, f.dataDir, f.filesDir]) {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.chmod(dir, 0o700);
    }
    if (!(await pathExists(f.instanceId))) {
      await this.writePrivate(f.instanceId, `${crypto.randomUUID()}\n`);
    }
    const instanceId = (await fs.readFile(f.instanceId, "utf8")).trim();
    if (!(await pathExists(f.envFile))) await this.writePrivate(f.envFile, this.envFile(ctx));
    if (!(await pathExists(f.compose))) await this.writePrivate(f.compose, this.composeFile(ctx, instanceId));

    await this.ensureImage();
    await this.composeRun(ctx, ["run", "--rm", "-T", SERVICE, "migrate"]);
  }

  public async createFirstAccount(ctx: ProvisioningContext, loginFile: string): Promise<void> {
    const login = JSON.parse(await fs.readFile(loginFile, "utf8")) as { username?: unknown; password?: unknown };
    if (typeof login.username !== "string" || typeof login.password !== "string") {
      throw new BoardError({ code: "CONFIG_INVALID", message: `Initial credentials file ${loginFile} is incomplete.` });
    }
    await this.ensureImage();
    const args = this.compose(ctx, ["run", "--rm", SERVICE, "user", "create", "-u", login.username, "-e", `${login.username}@localhost.invalid`]);
    await answerPasswordPrompts(this.docker, args, login.password, { cwd: ctx.instanceDir, env: this.env, timeoutMs: ACCOUNT_TIMEOUT_MS });
  }

  private async containers(ctx: ProvisioningContext): Promise<ContainerState[]> {
    const ids = (await this.run(["ps", "-a", "-q", "--filter", `label=com.docker.compose.project=${composeProjectName(ctx.profileName)}`]))
      .split("\n")
      .filter((id) => id.length > 0);
    const states: ContainerState[] = [];
    for (const id of ids) {
      const raw = await this.run(["inspect", "--format", "{{json .}}", id]);
      const c = JSON.parse(raw) as { Id: string; Config?: { Labels?: Record<string, string> }; State?: { Running?: boolean; StartedAt?: string } };
      states.push({
        id: c.Id,
        owner: c.Config?.Labels?.[OWNER_LABEL],
        running: c.State?.Running === true,
        startedAt: c.State?.StartedAt ?? "",
      });
    }
    return states;
  }

  public async start(ctx: ProvisioningContext): Promise<ManagedIdentity> {
    await this.ensureImage();
    const f = this.files(ctx);
    const instanceId = (await fs.readFile(f.instanceId, "utf8")).trim();
    // Never start a project that contains something this setup did not create.
    const foreign = (await this.containers(ctx)).filter((c) => c.owner !== instanceId);
    if (foreign.length > 0) {
      throw new BoardError({ code: "CONFLICT", message: `Compose project ${composeProjectName(ctx.profileName)} contains a container Board did not create. It was left untouched.` });
    }
    await this.composeRun(ctx, ["up", "--detach", SERVICE]);
    const ours = (await this.containers(ctx)).find((c) => c.owner === instanceId && c.running);
    if (ours === undefined) {
      throw new BoardError({ code: "PROVIDER_ERROR", message: `The Vikunja container did not start. Check \`docker compose --project-name ${composeProjectName(ctx.profileName)} logs\`.` });
    }
    return { kind: "container", ref: ours.id, startedAt: ours.startedAt, configPath: f.compose };
  }

  public async identify(ctx: ProvisioningContext, recorded: ManagedIdentity | null): Promise<IdentityStatus> {
    const f = this.files(ctx);
    if (!(await pathExists(f.compose)) || !(await pathExists(f.instanceId))) return { state: "absent" };
    const problem = await this.engineProblem();
    if (problem !== null) return { state: "ambiguous", reason: problem };
    if (recorded !== null && (recorded.kind !== "container" || recorded.configPath !== f.compose)) {
      return { state: "ambiguous", reason: "the recorded identity does not describe this profile's Compose install" };
    }
    const instanceId = (await fs.readFile(f.instanceId, "utf8")).trim();
    const containers = await this.containers(ctx);
    const foreign = containers.find((c) => c.owner !== instanceId);
    if (foreign !== undefined) {
      return { state: "ambiguous", reason: `Compose project ${composeProjectName(ctx.profileName)} contains a container this setup did not create` };
    }
    const runningContainers = containers.filter((c) => c.running);
    const [running] = runningContainers;
    if (running === undefined) return { state: "owned-stopped" };
    if (runningContainers.length !== 1 || recorded === null || running.id !== recorded.ref) {
      return { state: "ambiguous", reason: "the running container does not uniquely match the recorded managed identity" };
    }
    if (!(await answersAsVikunja(ctx.baseUrl))) {
      return { state: "ambiguous", reason: `the managed container does not answer as Vikunja ${VIKUNJA_RELEASE.version} at ${ctx.baseUrl}` };
    }
    return { state: "owned-running", identity: { kind: "container", ref: running.id, startedAt: running.startedAt, configPath: f.compose } };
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
      if (res.ok) return ((await res.json()) as { version?: unknown }).version === VIKUNJA_RELEASE.version;
    } catch {
      // not answering yet
    }
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
