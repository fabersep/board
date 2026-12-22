import * as assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runDoctorCommand } from "../src/commands/doctor.js";
import { runInitCommand } from "../src/commands/init.js";
import { runAddCommand, runListCommand, runShowCommand } from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { getInstallMethods } from "../src/provisioning/methods.js";
import { NativeVikunjaMethod, readProcessInfo } from "../src/provisioning/native.js";
import { runProvisionCommand, type ProvisionOptions } from "../src/provisioning/orchestrator.js";
import { currentPlatform, QUALIFIED_PLATFORMS, VIKUNJA_RELEASE } from "../src/provisioning/plans.js";
import type { ProvisioningMethod } from "../src/provisioning/types.js";
import { loadManagedRecord, saveManagedRecord, type ManagedRecord } from "../src/provisioning/state.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { StubMethod } from "./helpers/install-methods.js";
import { freePort, resolveVikunjaArchive } from "./helpers/vikunja.js";

/**
 * Native Vikunja installation without Docker (FR-12), on the real pinned v2.9.1
 * executable. The cached archive replaces the network download; its SHA-256 is still
 * verified by the shipped method. Every service started here is stopped by its
 * verified recorded process ID.
 */

const execFileAsync = promisify(execFile);
const archive = resolveVikunjaArchive();
const qualifiedHere = QUALIFIED_PLATFORMS["install-native"].includes(currentPlatform());
const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), "helpers", "native-setup-child.js");

function nativeMethod(source: string): NativeVikunjaMethod {
  return new NativeVikunjaMethod({ download: (_url, destination) => fs.copyFile(source, destination) });
}

function opts(home: DisposableHome, methods: readonly ProvisioningMethod[], port: number): ProvisionOptions {
  return { methods, access: "write", confirm: async () => true, port, setupTimeoutMs: 60_000, pathOptions: { env: home.env } };
}

async function record(home: DisposableHome): Promise<ManagedRecord> {
  const rec = await loadManagedRecord(resolveBoardPaths({ env: home.env }).stateDir, "local-vikunja");
  assert.ok(rec !== null);
  return rec;
}

/** Stop the managed service this test started, only after re-checking its identity. */
async function stopManaged(home: DisposableHome): Promise<void> {
  const rec = await loadManagedRecord(resolveBoardPaths({ env: home.env }).stateDir, "local-vikunja").catch(() => null);
  const pid = rec?.identity?.pid;
  if (rec === null || rec.identity === null || pid === undefined) return;
  const info = await readProcessInfo(pid);
  if (info === null || !info.command.includes(rec.identity.configPath)) return;
  process.kill(pid, "SIGTERM");
  for (let i = 0; i < 50 && (await readProcessInfo(pid)) !== null; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function withHome(fn: (home: DisposableHome) => Promise<void>): Promise<void> {
  const home = await createDisposableHome();
  try {
    const init = await runInitCommand({ profileName: "dev", access: "write", projectKey: "KEEP", pathOptions: { env: home.env } });
    assert.equal(init.preview, false);
    await fn(home);
  } finally {
    await stopManaged(home);
    await home.cleanup();
  }
}

async function listenAddresses(pid: number): Promise<string[]> {
  const { stdout } = await execFileAsync("/usr/sbin/lsof", ["-nP", "-a", "-p", String(pid), "-iTCP", "-sTCP:LISTEN", "-Fn"]);
  return stdout.split("\n").filter((l) => l.startsWith("n")).map((l) => l.slice(1));
}

function alive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

describe("Native installation qualification (FR-12, AC-114, AC-132)", () => {
  it("AC-114: offers native installation without Docker only where it is qualified", async () => {
    const native = getInstallMethods().find((m) => m.mode === "install-native");
    assert.ok(native !== undefined, "the native method ships in this release");
    assert.equal(native.qualification("darwin-arm64").qualified, true);
    for (const platform of ["darwin-x64", "linux-x64", "linux-arm64", "win32-x64", "win32-arm64"]) {
      assert.equal(native.qualification(platform).qualified, false, `${platform} stays hidden until qualified`);
    }

    const home = await createDisposableHome();
    try {
      // Docker is absent from PATH; the preview reads nothing beyond preflight and creates nothing.
      const env = { ...home.env, PATH: "/usr/bin:/bin" };
      const preview = runProvisionCommand({
        mode: "install-native",
        preview: true,
        confirm: async () => false,
        port: await freePort(),
        pathOptions: { env },
      });
      if (!qualifiedHere) {
        await assert.rejects(preview, (err: unknown) => isBoardError(err) && err.code === "UNSUPPORTED_OPERATION");
        return;
      }
      const result = await preview;
      assert.equal(result.status, "preview");
      assert.equal(result.plan.mode, "install-native");
      assert.deepEqual(result.plan.details.downloads, [VIKUNJA_RELEASE.native["darwin-arm64"]?.url], "only the pinned archive, no container image");
      await assert.rejects(() => fs.access(result.plan.instanceDir), "preview creates nothing");
    } finally {
      await home.cleanup();
    }
  });
});

describe(
  "Native Vikunja installation on a real pinned executable (FR-12)",
  {
    skip:
      archive === null
        ? "pinned Vikunja archive not found (set FABER_BOARD_VIKUNJA_ARCHIVE)"
        : !qualifiedHere
          ? `native installation is not qualified for ${currentPlatform()}`
          : false,
  },
  () => {
    it("AC-97 / AC-98 / AC-119 / AC-128: a fresh private install keeps running on loopback after setup exits", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        // Setup runs in its own process, which exits before the checks below.
        const { stdout } = await execFileAsync(process.execPath, [CHILD, archive, String(port)], { env: home.env, timeout: 180_000 });
        assert.match(stdout, /"status":"ready"/);

        const rec = await record(home);
        const pid = rec.identity?.pid;
        assert.ok(pid !== undefined);
        // AC-128: still reachable after the setup process has exited.
        const info = await fetch(`http://127.0.0.1:${port}/api/v1/info`);
        assert.equal(((await info.json()) as { version: string }).version, "v2.9.1");
        const { stdout: ps } = await execFileAsync("/bin/ps", ["-o", "ppid=,user=", "-p", String(pid)]);
        const [ppid, user] = ps.trim().split(/\s+/);
        assert.equal(ppid, "1", "detached from the setup process");
        // AC-119: runs as the current user without elevation.
        const { stdout: me } = await execFileAsync("/usr/bin/id", ["-un"]);
        assert.equal(user, me.trim());

        // AC-98: only loopback listeners.
        const addresses = await listenAddresses(pid);
        assert.ok(addresses.length > 0);
        for (const address of addresses) assert.match(address, /^127\.0\.0\.1:/);

        // Private, isolated storage.
        for (const dir of [rec.instanceDir, path.join(rec.instanceDir, "data"), path.join(rec.instanceDir, "files")]) {
          assert.equal((await fs.stat(dir)).mode & 0o077, 0, `${dir} is user-only`);
        }
        assert.equal((await fs.stat(path.join(rec.instanceDir, "config.yml"))).mode & 0o077, 0);
        await assert.rejects(() => fs.access(path.join(rec.instanceDir, "download")), "the archive is removed after extraction");

        // AC-97: starter project usable through the managed service.
        const card = await runAddCommand({ title: "Native card", pathOptions: { env: home.env } });
        assert.equal((await runShowCommand({ cardKey: card.card.key, pathOptions: { env: home.env } })).card.stage, "backlog");
        const doctor = await runDoctorCommand({ pathOptions: { env: home.env } });
        const service = doctor.checks.find((c) => c.id === "managed_service");
        assert.ok(service !== undefined && service.status === "pass", JSON.stringify(service));
        assert.ok(service.message.includes(`kill ${pid}`));
        const paths = resolveBoardPaths({ env: home.env });
        const tokenFile = path.join(paths.credentialsDir, `${rec.credentialRef}.secret`);
        await fs.chmod(tokenFile, 0o644);
        const insecure = await runDoctorCommand({ pathOptions: { env: home.env } });
        assert.equal(insecure.checks.find((c) => c.id === "permissions")?.status, "fail");
        await fs.chmod(tokenFile, 0o600);
      });
    });

    it("AC-115: refuses to run anything from an archive that fails verification", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        const corrupt = path.join(home.rootDir, "corrupt.zip");
        const bytes = await fs.readFile(archive);
        bytes[bytes.length - 100] = (bytes[bytes.length - 100] ?? 0) ^ 0xff;
        await fs.writeFile(corrupt, bytes);

        await assert.rejects(
          () => runProvisionCommand(opts(home, [nativeMethod(corrupt)], port)),
          (err: unknown) => isBoardError(err) && /failed SHA-256 verification/.test(err.message) && /Nothing was extracted or run/.test(err.message),
        );
        const rec = await record(home);
        assert.equal(rec.steps.prepared, false);
        assert.equal(rec.identity, null, "no process was started");
        await assert.rejects(() => fs.access(path.join(rec.instanceDir, "bin", "vikunja-v2.9.1-darwin-10.15-arm64")));
        await assert.rejects(() => fs.access(path.join(rec.instanceDir, "download")));
        const config = await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile);
        assert.equal(config?.activeProfile, "dev", "the working profile stays active");
      });
    });

    it("AC-100 / AC-127: restart keeps data and never touches an unrelated process", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        assert.equal((await runProvisionCommand(opts(home, [nativeMethod(archive)], port))).status, "ready");
        const key = (await runAddCommand({ title: "Survives restart", pathOptions: { env: home.env } })).card.key;
        await stopManaged(home);

        // AC-127: after a crash, a different process holds the recorded address.
        const foreign = http.createServer((_req, res) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end('{"version":"v2.9.1"}');
        });
        await new Promise<void>((resolve) => foreign.listen(port, "127.0.0.1", resolve));
        try {
          await assert.rejects(
            () => runProvisionCommand(opts(home, [nativeMethod(archive)], port)),
            (err: unknown) => isBoardError(err) && err.code === "CONFLICT",
          );
          assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200, "the unrelated service keeps running");
        } finally {
          foreign.closeAllConnections();
          await new Promise<void>((resolve) => foreign.close(() => resolve()));
        }

        // The recorded PID now belongs to an unrelated program: it is left alone.
        const unrelated = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
        try {
          const paths = resolveBoardPaths({ env: home.env });
          const stale = await record(home);
          assert.ok(stale.identity !== null && unrelated.pid !== undefined);
          await saveManagedRecord(paths.stateDir, { ...stale, identity: { ...stale.identity, pid: unrelated.pid } });

          // AC-100: repeat setup starts the same instance; the card keeps its key.
          const again = await runProvisionCommand(opts(home, [nativeMethod(archive)], port));
          assert.equal(again.status, "ready");
          assert.ok(alive(unrelated), "the unrelated process was not touched");
          assert.equal((await runShowCommand({ cardKey: key, pathOptions: { env: home.env } })).card.title, "Survives restart");
          assert.notEqual((await record(home)).identity?.pid, unrelated.pid);
        } finally {
          unrelated.kill("SIGTERM");
        }
      });
    });

    it("AC-127: refuses to reuse or stop a managed-looking process whose identity does not match", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        assert.equal((await runProvisionCommand(opts(home, [nativeMethod(archive)], port))).status, "ready");
        const paths = resolveBoardPaths({ env: home.env });
        const good = await record(home);
        assert.ok(good.identity !== null && good.identity.pid !== undefined);
        await saveManagedRecord(paths.stateDir, { ...good, identity: { ...good.identity, startedAt: "Thu Jan  1 00:00:00 2026" } });
        try {
          await assert.rejects(
            () => runProvisionCommand(opts(home, [nativeMethod(archive)], port)),
            (err: unknown) => isBoardError(err) && err.code === "CONFLICT" && /start time differs/.test(err.message),
          );
          const doctor = await runDoctorCommand({ pathOptions: { env: home.env } });
          assert.equal(doctor.checks.find((c) => c.id === "managed_service")?.status, "fail");
          await assert.rejects(() => runListCommand({ pathOptions: { env: home.env } }), /could not be verified/);
          await saveManagedRecord(paths.stateDir, { ...good, identity: null });
          const unrecorded = await runDoctorCommand({ pathOptions: { env: home.env } });
          const service = unrecorded.checks.find((c) => c.id === "managed_service");
          assert.equal(service?.status, "fail");
          assert.match(service.message, /identity was not recorded/);
          await assert.rejects(() => runListCommand({ pathOptions: { env: home.env } }), /could not be verified/);
          assert.equal((await record(home)).identity, null, "only setup adopts the process");
        } finally {
          await saveManagedRecord(paths.stateDir, good);
        }
      });
    });

    it("AC-264: repeating setup adopts the running service whose identity was not recorded", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        assert.equal((await runProvisionCommand(opts(home, [nativeMethod(archive)], port))).status, "ready");
        const paths = resolveBoardPaths({ env: home.env });
        const good = await record(home);
        await saveManagedRecord(paths.stateDir, { ...good, identity: null });
        try {
          const again = await runProvisionCommand(opts(home, [nativeMethod(archive)], port));
          assert.equal(again.status, "ready");
          assert.equal(again.reused, true, "no second service was started");
          assert.deepEqual((await record(home)).identity, good.identity);
          await runListCommand({ pathOptions: { env: home.env } });
        } finally {
          await saveManagedRecord(paths.stateDir, good);
        }
      });
    });

    it("AC-116: an install that cannot restart is never replaced, even when another method is available", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        assert.equal((await runProvisionCommand(opts(home, [nativeMethod(archive)], port))).status, "ready");
        await runAddCommand({ title: "Kept", pathOptions: { env: home.env } });
        await stopManaged(home);
        const rec = await record(home);
        // The installed executable is damaged; integrity is checked before every launch.
        await fs.appendFile(path.join(rec.instanceDir, "bin", "vikunja-v2.9.1-darwin-10.15-arm64"), "tampered");

        const compose = new StubMethod({ mode: "install-compose", behavior: "ready" });
        try {
          await assert.rejects(
            () => runProvisionCommand(opts(home, [nativeMethod(archive), compose], port)),
            (err: unknown) => isBoardError(err) && /does not match its pinned SHA-256/.test(err.message),
          );
          assert.deepEqual(compose.calls, [], "no replacement instance with another method");
          assert.equal((await record(home)).mode, "install-native");
          assert.ok((await fs.stat(rec.storage.database)).size > 0, "the original data stays in place");
          const managed = await fs.readdir(path.dirname(rec.instanceDir));
          assert.deepEqual(managed, ["local-vikunja"], "no second instance directory");
        } finally {
          await compose.stop();
        }
      });
    });
  },
);
