import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { readProcessInfo } from "../../src/provisioning/native.js";
import type {
  IdentityStatus,
  InstallPlanDetails,
  ManagedIdentity,
  MethodPreflight,
  MethodQualification,
  ProvisioningContext,
  ProvisioningMethod,
  StorageLocations,
} from "../../src/provisioning/types.js";
import { startRecordingProxy, type RecordingProxy } from "./boards.js";
import {
  createUserViaPty,
  freePort,
  PINNED,
  sha256File,
  stopProcess,
  writeVikunjaConfig,
} from "./vikunja.js";

/**
 * Fixture installation methods for the shared provisioning tests (FR-12). They let
 * the orchestrator be proven before the native and Compose methods are qualified.
 */

const DETAILS: InstallPlanDetails = {
  upstream: "https://github.com/go-vikunja/vikunja/releases/tag/v2.9.1",
  version: "v2.9.1",
  artifact: "fixture",
  licenseName: "AGPL-3.0-or-later",
  licenseUrl: "https://github.com/go-vikunja/vikunja/blob/main/LICENSE",
  downloads: [],
  services: ["fixture Vikunja process"],
  storage: ["instance directory"],
  networkExposure: "127.0.0.1 only",
  stopProcedure: "stop the fixture process",
  startProcedure: "repeat faber-board init for this profile",
};

export type StubBehavior = "silent" | "registration-open" | "ready";

export interface StubOptions {
  readonly qualified?: boolean;
  readonly automaticFirstAccess?: boolean;
  readonly available?: boolean;
  readonly behavior?: StubBehavior;
  readonly mode?: "install-native" | "install-compose";
}

/** Records calls; `start` serves a minimal /info on the context port. */
export class StubMethod implements ProvisioningMethod {
  public readonly mode: "install-native" | "install-compose";
  public readonly displayName: string;
  public readonly calls: string[] = [];
  private server: http.Server | null = null;

  public constructor(private readonly options: StubOptions = {}) {
    this.mode = options.mode ?? "install-native";
    this.displayName = `Stub ${this.mode}`;
  }

  public qualification(): MethodQualification {
    return {
      mode: this.mode,
      qualified: this.options.qualified ?? true,
      automaticFirstAccess: this.options.automaticFirstAccess ?? true,
    };
  }

  public async preflight(): Promise<MethodPreflight> {
    this.calls.push("preflight");
    return this.options.available === false ? { available: false, reason: "container engine is not running" } : { available: true };
  }

  public describe(): InstallPlanDetails {
    return DETAILS;
  }

  public async prepare(ctx: ProvisioningContext): Promise<void> {
    this.calls.push("prepare");
    fs.mkdirSync(ctx.instanceDir, { recursive: true, mode: 0o700 });
  }

  public async createFirstAccount(): Promise<void> {
    this.calls.push("createFirstAccount");
  }

  public async start(ctx: ProvisioningContext): Promise<ManagedIdentity> {
    this.calls.push("start");
    const behavior = this.options.behavior ?? "silent";
    if (behavior !== "silent") {
      this.server = http.createServer((req, res) => {
        if (req.url === "/api/v1/info") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ version: "v2.9.1", auth: { local: { registration_enabled: behavior === "registration-open" } } }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
      const server = this.server;
      await new Promise<void>((resolve) => server.listen(ctx.port, "127.0.0.1", resolve));
    }
    return { kind: "process", ref: "stub", startedAt: new Date().toISOString(), configPath: ctx.instanceDir, pid: process.pid };
  }

  public async identify(ctx: ProvisioningContext, recorded: ManagedIdentity | null): Promise<IdentityStatus> {
    if (this.server?.listening && recorded !== null) return { state: "owned-running", identity: recorded };
    return fs.existsSync(ctx.instanceDir) ? { state: "owned-stopped" } : { state: "absent" };
  }

  public storage(ctx: ProvisioningContext): StorageLocations {
    return { database: path.join(ctx.instanceDir, "db"), attachments: path.join(ctx.instanceDir, "files") };
  }

  public async stop(): Promise<void> {
    const server = this.server;
    if (server !== null) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      this.server = null;
    }
  }
}

export interface HarnessOptions {
  readonly archive: string;
  /** Fail the first matching request once, through the loopback front proxy. */
  readonly failOnce?: (method: string, path: string) => boolean;
}

/**
 * Real Vikunja v2.9.1 binary run the way a native install would: private instance
 * directory, isolated config, PTY account creation, loopback only. A front proxy on
 * the context port allows fault injection.
 */
export class HarnessMethod implements ProvisioningMethod {
  public readonly mode = "install-native" as const;
  public readonly displayName = "Fixture native Vikunja";
  private proc: ChildProcess | null = null;
  private proxy: RecordingProxy | null = null;

  public constructor(private readonly options: HarnessOptions) {}

  public qualification(): MethodQualification {
    return { mode: this.mode, qualified: true, automaticFirstAccess: true };
  }

  public async preflight(): Promise<MethodPreflight> {
    return fs.existsSync(this.options.archive) ? { available: true } : { available: false, reason: "archive missing" };
  }

  public describe(): InstallPlanDetails {
    return { ...DETAILS, artifact: path.basename(this.options.archive) };
  }

  private entry(): { binary: string; sha256: string } {
    const entry = PINNED[`${process.platform}-${process.arch}`];
    if (entry === undefined) throw new Error("no pinned artifact for this platform");
    return entry;
  }

  private files(ctx: ProvisioningContext): { bin: string; config: string; portFile: string; data: string; filesDir: string; logs: string } {
    return {
      bin: path.join(ctx.instanceDir, "bin", this.entry().binary),
      config: path.join(ctx.instanceDir, "config.yml"),
      portFile: path.join(ctx.instanceDir, "internal-port"),
      data: path.join(ctx.instanceDir, "data"),
      filesDir: path.join(ctx.instanceDir, "files"),
      logs: path.join(ctx.instanceDir, "logs"),
    };
  }

  public async prepare(ctx: ProvisioningContext): Promise<void> {
    if (sha256File(this.options.archive) !== this.entry().sha256) throw new Error("archive digest mismatch");
    const f = this.files(ctx);
    for (const dir of [ctx.instanceDir, path.dirname(f.bin), f.data, f.filesDir, f.logs]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    if (!fs.existsSync(f.bin)) {
      if (spawnSync("unzip", ["-q", "-o", this.options.archive, "-d", path.dirname(f.bin)]).status !== 0) throw new Error("unzip failed");
    }
    if (!fs.existsSync(f.config)) {
      const internal = await freePort();
      fs.writeFileSync(f.portFile, String(internal), { mode: 0o600 });
      writeVikunjaConfig(f.config, { port: internal, dataDir: f.data, filesDir: f.filesDir, logsDir: f.logs });
    }
    if (spawnSync(f.bin, ["--config", f.config, "migrate"], { timeout: 60_000 }).status !== 0) throw new Error("migrate failed");
  }

  public async createFirstAccount(ctx: ProvisioningContext, loginFile: string): Promise<void> {
    const login = JSON.parse(fs.readFileSync(loginFile, "utf8")) as { username: string; password: string };
    createUserViaPty(this.files(ctx).bin, this.files(ctx).config, login.username, login.password);
  }

  public async start(ctx: ProvisioningContext): Promise<ManagedIdentity> {
    const f = this.files(ctx);
    const internal = Number(fs.readFileSync(f.portFile, "utf8"));
    const proc = spawn(f.bin, ["--config", f.config, "web"], { stdio: "ignore" });
    this.proc = proc;
    this.proxy = await startRecordingProxy(`http://127.0.0.1:${internal}`, {
      port: ctx.port,
      ...(this.options.failOnce !== undefined ? { failOnce: this.options.failOnce } : {}),
    });
    // Record the identity the way the shipped native method checks it (executable, config, start time).
    const info = proc.pid !== undefined ? await readProcessInfo(proc.pid) : null;
    return {
      kind: "process",
      ref: f.bin,
      startedAt: info?.startedAt ?? new Date().toISOString(),
      configPath: f.config,
      ...(proc.pid !== undefined ? { pid: proc.pid } : {}),
    };
  }

  public async identify(ctx: ProvisioningContext, recorded: ManagedIdentity | null): Promise<IdentityStatus> {
    const f = this.files(ctx);
    if (recorded !== null && this.proc !== null && this.proc.exitCode === null && recorded.pid === this.proc.pid && recorded.configPath === f.config) {
      return { state: "owned-running", identity: recorded };
    }
    if (!fs.existsSync(f.config)) return { state: "absent" };
    return { state: "owned-stopped" };
  }

  public storage(ctx: ProvisioningContext): StorageLocations {
    return { database: path.join(this.files(ctx).data, "vikunja.db"), attachments: this.files(ctx).filesDir };
  }

  public async stop(): Promise<void> {
    if (this.proxy !== null) await this.proxy.close();
    if (this.proc !== null) await stopProcess(this.proc);
    this.proxy = null;
    this.proc = null;
  }
}
