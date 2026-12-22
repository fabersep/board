import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";
import { runInitCommand } from "../src/commands/init.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { getProviderCatalogEntry } from "../src/providers/registry.js";
import { runProvisionCommand, type ProvisionOptions } from "../src/provisioning/orchestrator.js";
import { currentPlatform, QUALIFIED_PLATFORMS } from "../src/provisioning/plans.js";
import { loadManagedRecord } from "../src/provisioning/state.js";
import type { ManagedIdentity, ProvisioningContext } from "../src/provisioning/types.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { runCli } from "./helpers/boards.js";
import { StubMethod } from "./helpers/install-methods.js";
import { freePort } from "./helpers/vikunja.js";

/** Shared provisioning safety, proven with fixture methods (FR-12). */

function rejectsWith(code: string, fragment?: string): (err: unknown) => boolean {
  return (err: unknown) =>
    isBoardError(err) && err.code === code && (fragment === undefined || err.message.includes(fragment));
}

async function withWorkingSqlite(fn: (home: DisposableHome) => Promise<void>): Promise<void> {
  const home = await createDisposableHome();
  try {
    const init = await runInitCommand({ profileName: "dev", access: "write", projectKey: "KEEP", pathOptions: { env: home.env } });
    assert.equal(init.preview, false);
    await fn(home);
  } finally {
    await home.cleanup();
  }
}

async function assertNothingCreated(home: DisposableHome, profileName = "local-vikunja"): Promise<void> {
  const paths = resolveBoardPaths({ env: home.env });
  const config = await loadBoardConfig(paths.configFile);
  assert.equal(config?.activeProfile, "dev", "the working profile stays active");
  assert.equal(config?.profiles[profileName], undefined);
  assert.equal(await loadManagedRecord(paths.stateDir, profileName), null);
  await assert.rejects(() => fs.access(path.join(paths.dataDir, "managed", profileName)));
  await assert.rejects(() => fs.access(path.join(paths.credentialsDir, `managed-${profileName}-login.json`)));
}

function options(home: DisposableHome, extra: Partial<ProvisionOptions> & { methods: NonNullable<ProvisionOptions["methods"]> }, port: number): ProvisionOptions {
  return {
    confirm: async () => true,
    port,
    setupTimeoutMs: 600,
    pathOptions: { env: home.env },
    ...extra,
  };
}

describe("Safe provider selection (FR-03, FR-12)", () => {
  it("AC-91 / AC-132: offers an installation action only where a method is qualified for this platform", async () => {
    const vikunja = getProviderCatalogEntry("vikunja");
    assert.ok(vikunja !== undefined);
    const modes = ["install-native", "install-compose"] as const;
    const qualified = modes.filter((m) => QUALIFIED_PLATFORMS[m].includes(currentPlatform()));
    const hidden = modes.filter((m) => !qualified.includes(m));
    const expected = ["connect", ...qualified];
    assert.deepEqual(vikunja.modes.filter((m) => m.qualified).map((m) => m.mode), expected);

    await withWorkingSqlite(async (home) => {
      const preview = await runCli(["init", "--preview"], home);
      assert.match(preview.stdout, new RegExp(`Vikunja \\(vikunja\\) \\[modes: ${expected.join(", ")}\\]`));
      for (const mode of hidden) {
        assert.doesNotMatch(preview.stdout, new RegExp(mode));
        const res = await runCli(["init", "--provider", "vikunja", "--install", mode.replace("install-", ""), "--yes"], home);
        assert.equal(res.exitCode, 1);
        assert.match(res.stderr, new RegExp(`${mode} is not qualified|No local Vikunja installation method is qualified`));
        assert.match(res.stderr, /Local SQLite/);
        assert.match(res.stderr, /existing Vikunja server/);
        await assertNothingCreated(home);
      }

      // A platform with no qualified method offers nothing but the safe alternatives.
      await assert.rejects(
        () => runProvisionCommand({ confirm: async () => true, platform: "freebsd-x64", pathOptions: { env: home.env } }),
        rejectsWith("UNSUPPORTED_OPERATION", "No local Vikunja installation method is qualified for freebsd-x64"),
      );
      await assertNothingCreated(home);
    });
  });

  it("AC-132 / AC-108: hides methods that are unqualified on this platform or need manual first access", async () => {
    await withWorkingSqlite(async (home) => {
      const port = await freePort();
      const compose = new StubMethod({ mode: "install-compose", qualified: true });
      const native = new StubMethod({ mode: "install-native", qualified: false });
      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [compose, native], mode: "install-native" }, port)),
        rejectsWith("UNSUPPORTED_OPERATION", "install-native is not qualified"),
      );
      const manual = new StubMethod({ mode: "install-native", automaticFirstAccess: false });
      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [manual] }, port)),
        rejectsWith("UNSUPPORTED_OPERATION", "No local Vikunja installation method is qualified"),
      );
      assert.deepEqual(native.calls, []);
      assert.deepEqual(manual.calls, []);
      await assertNothingCreated(home);
    });
  });

  it("AC-93: a missing runtime offers SQLite and existing-server connection without changing the selection", async () => {
    await withWorkingSqlite(async (home) => {
      const compose = new StubMethod({ mode: "install-compose", available: false });
      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [compose] }, await freePort())),
        (err: unknown) =>
          rejectsWith("UNSUPPORTED_OPERATION", "container engine is not running")(err) &&
          /Local SQLite/.test((err as Error).message) &&
          /existing Vikunja server/.test((err as Error).message),
      );
      assert.deepEqual(compose.calls, ["preflight"]);
      await assertNothingCreated(home);
    });
  });
});

describe("Preview, confirmation and preflight protect existing state (FR-12)", () => {
  it("AC-92: preview downloads nothing, starts nothing and writes nothing", async () => {
    await withWorkingSqlite(async (home) => {
      const method = new StubMethod({ behavior: "ready" });
      const result = await runProvisionCommand(options(home, { methods: [method], preview: true }, await freePort()));
      assert.equal(result.status, "preview");
      assert.equal(result.plan.details.version, "v2.9.1");
      assert.match(result.plan.localUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.deepEqual(method.calls, ["preflight"]);
      await assertNothingCreated(home);
    });
  });

  it("AC-96: declining the confirmation creates nothing", async () => {
    await withWorkingSqlite(async (home) => {
      const method = new StubMethod({ behavior: "ready" });
      let shown = false;
      const result = await runProvisionCommand(
        options(home, { methods: [method], confirm: async (plan) => { shown = plan.details.licenseName.length > 0; return false; } }, await freePort()),
      );
      assert.equal(result.status, "cancelled");
      assert.equal(shown, true, "the plan with license details was shown before asking");
      assert.deepEqual(method.calls, ["preflight"]);
      await assertNothingCreated(home);
    });
  });

  it("AC-95: an occupied port stops provisioning before any change", async () => {
    await withWorkingSqlite(async (home) => {
      const blocker = net.createServer();
      await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
      const port = (blocker.address() as net.AddressInfo).port;
      try {
        const method = new StubMethod({ behavior: "ready" });
        await assert.rejects(
          async () => runProvisionCommand(options(home, { methods: [method] }, port)),
          rejectsWith("CONFLICT", `Port ${port}`),
        );
        assert.deepEqual(method.calls, []);
        await assertNothingCreated(home);
      } finally {
        blocker.close();
      }
    });
  });

  it("AC-107: never takes over a same-named directory or profile it did not create", async () => {
    await withWorkingSqlite(async (home) => {
      const paths = resolveBoardPaths({ env: home.env });
      const foreign = path.join(paths.dataDir, "managed", "local-vikunja");
      await fs.mkdir(foreign, { recursive: true });
      await fs.writeFile(path.join(foreign, "keep.txt"), "not Board's");
      const method = new StubMethod({ behavior: "ready" });
      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [method] }, await freePort())),
        rejectsWith("CONFLICT", "was not created by Board"),
      );
      assert.equal(await fs.readFile(path.join(foreign, "keep.txt"), "utf8"), "not Board's");

      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [method], profileName: "dev" }, await freePort())),
        rejectsWith("CONFLICT", "already exists"),
      );
      assert.deepEqual(method.calls, []);
      const config = await loadBoardConfig(paths.configFile);
      assert.equal(config?.profiles["dev"]?.provider, "sqlite");
    });
  });

  // Root ignores folder permissions, so this cannot be shown in a container that runs as root.
  it("refuses inaccessible storage before creating anything", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
    await withWorkingSqlite(async (home) => {
      const paths = resolveBoardPaths({ env: home.env });
      await fs.chmod(paths.dataDir, 0o500);
      const method = new StubMethod({ behavior: "ready" });
      try {
        await assert.rejects(
          async () => runProvisionCommand(options(home, { methods: [method] }, await freePort())),
          rejectsWith("PERMISSION_ERROR", "not writable"),
        );
        assert.deepEqual(method.calls, []);
      } finally {
        await method.stop();
        await fs.chmod(paths.dataDir, 0o700);
      }
      await assertNothingCreated(home);
    });
  });

  it("AC-129: creates no account when the initial credentials file is not user-only", { skip: process.platform === "win32" }, async () => {
    await withWorkingSqlite(async (home) => {
      const paths = resolveBoardPaths({ env: home.env });
      const loginFile = path.join(paths.credentialsDir, "managed-local-vikunja-login.json");
      await fs.writeFile(loginFile, '{"username":"x","password":"y"}', { mode: 0o644 });
      await fs.chmod(loginFile, 0o644);
      const method = new StubMethod({ behavior: "ready" });
      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [method] }, await freePort())),
        rejectsWith("PERMISSION_ERROR", "accessible to other users"),
      );
      assert.ok(!method.calls.includes("createFirstAccount"));
      assert.ok(!method.calls.includes("prepare"));
      const config = await loadBoardConfig(paths.configFile);
      assert.equal(config?.activeProfile, "dev");
    });
  });
});

describe("Failed verification keeps the working connection (FR-12 Verify)", () => {
  it("AC-99: a readiness timeout leaves the original connection active and records a resume point", { skip: process.platform === "win32" ? "local installation is refused on Windows before this step" : false }, async () => {
    await withWorkingSqlite(async (home) => {
      const method = new StubMethod({ behavior: "silent" });
      await assert.rejects(
        async () => runProvisionCommand(options(home, { methods: [method] }, await freePort())),
        (err: unknown) =>
          rejectsWith("PROVIDER_ERROR", "did not become ready")(err) &&
          /previously active connection is unchanged/.test((err as Error).message) &&
          /Resume with/.test((err as Error).message),
      );
      const paths = resolveBoardPaths({ env: home.env });
      const config = await loadBoardConfig(paths.configFile);
      assert.equal(config?.activeProfile, "dev");
      assert.equal(config?.profiles["local-vikunja"], undefined);
      const record = await loadManagedRecord(paths.stateDir, "local-vikunja");
      assert.equal(record?.steps.accountCreated, true);
      assert.equal(record?.steps.activated, false);
    });
  });

  it("AC-263: setup writes the identity to disk while the method is still starting", { skip: process.platform === "win32" ? "local installation is refused on Windows before this step" : false }, async () => {
    await withWorkingSqlite(async (home) => {
      const { stateDir } = resolveBoardPaths({ env: home.env });
      const early: ManagedIdentity = { kind: "process", ref: "stub", startedAt: "early", configPath: "stub", pid: 4242 };
      let onDisk: ManagedIdentity | null | undefined;
      const method = new StubMethod();
      method.start = async (_ctx: ProvisioningContext, onStarted?: (identity: ManagedIdentity) => Promise<void>) => {
        await onStarted?.(early);
        onDisk = (await loadManagedRecord(stateDir, "local-vikunja"))?.identity;
        throw new Error("stopped while starting");
      };
      await assert.rejects(async () => runProvisionCommand(options(home, { methods: [method] }, await freePort())), /stopped while starting/);
      assert.deepEqual(onDisk, early);
      assert.deepEqual((await loadManagedRecord(stateDir, "local-vikunja"))?.identity, early, "a failed start keeps it for the next setup");
    });
  });

  it("AC-111: refuses to activate an instance with public registration enabled", { skip: process.platform === "win32" ? "local installation is refused on Windows before this step" : false }, async () => {
    await withWorkingSqlite(async (home) => {
      const method = new StubMethod({ behavior: "registration-open" });
      try {
        await assert.rejects(
          async () => runProvisionCommand(options(home, { methods: [method] }, await freePort())),
          rejectsWith("PERMISSION_ERROR", "registration could not be verified as disabled"),
        );
        const config = await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile);
        assert.equal(config?.activeProfile, "dev");
      } finally {
        await method.stop();
      }
    });
  });
});
