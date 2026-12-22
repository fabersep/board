import * as assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { NativeVikunjaMethod, type NativeSystem, type ProcessInfo } from "../src/provisioning/native.js";
import { VIKUNJA_RELEASE, type NativeArtifact } from "../src/provisioning/plans.js";
import type { ManagedIdentity, ProvisioningContext } from "../src/provisioning/types.js";
import { freePort } from "./helpers/vikunja.js";

/**
 * Resuming a native first start that was slower than the settle time (FR-12, AC-263 – AC-265).
 * No Vikunja is downloaded or run: the process probes and the launcher are replaced, and a
 * small local server stands in for the service's answer.
 */

const PLATFORM = "test-x64";
const CONTENT = "not a real executable";
const STARTED_AT = "Tue Dec 22 11:30:00 2026";

interface Fixture {
  readonly ctx: ProvisioningContext;
  readonly binary: string;
  readonly config: string;
  readonly make: (system: Partial<NativeSystem>) => NativeVikunjaMethod;
}

async function withInstance(run: (fx: Fixture) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "board-native-resume-"));
  try {
    const port = await freePort();
    const binary = path.join(dir, "bin", "vikunja");
    const config = path.join(dir, "config.yml");
    await fs.mkdir(path.join(dir, "bin"));
    await fs.mkdir(path.join(dir, "logs"));
    await fs.writeFile(binary, CONTENT, { mode: 0o700 });
    await fs.writeFile(config, "service:\n");
    const artifact: NativeArtifact = {
      asset: "vikunja.zip",
      binary: "vikunja",
      url: "https://example.invalid/vikunja.zip",
      sha256: "0".repeat(64),
      binarySha256: crypto.createHash("sha256").update(CONTENT).digest("hex"),
    };
    const ctx: ProvisioningContext = { profileName: "p", instanceDir: dir, port, baseUrl: `http://127.0.0.1:${port}`, platform: PLATFORM };
    await run({ ctx, binary, config, make: (system) => new NativeVikunjaMethod({ artifacts: { [PLATFORM]: artifact }, system }) });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** A loopback server that answers like the service, with the given version. */
async function listenAs(port: number, version: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    res.writeHead(req.url === "/api/v1/info" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify({ version }));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}

async function close(server: http.Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

const info = (command: string): ProcessInfo => ({ startedAt: STARTED_AT, command });

describe("Native first start that outlasts the settle time (FR-12)", () => {
  it("AC-263: start hands over the identity before readiness and before returning", async () => {
    await withInstance(async ({ ctx, binary, config, make }) => {
      const events: string[] = [];
      let alive = false;
      const method = make({
        settleMs: 150,
        spawnService: () => {
          setTimeout(() => (alive = true), 60);
          return { pid: 4242, unref: () => undefined, exitCode: null, signalCode: null };
        },
        readProcessInfo: async () => (alive ? info(`${binary} --config ${config} web`) : null),
      });
      const identity = await method.start(ctx, async (early) => {
        events.push(`saved ${early.pid}`);
      });
      events.push("returned");
      assert.deepEqual(events, ["saved 4242", "returned"]);
      assert.deepEqual(identity, { kind: "process", ref: binary, startedAt: STARTED_AT, configPath: config, pid: 4242 });
    });
  });

  it("AC-263: a process that becomes readable only when the settle time ends is still recorded", async () => {
    await withInstance(async ({ ctx, binary, config, make }) => {
      const saved: ManagedIdentity[] = [];
      const method = make({
        settleMs: 0,
        spawnService: () => ({ pid: 4242, unref: () => undefined, exitCode: null, signalCode: null }),
        readProcessInfo: async () => info(`${binary} --config ${config} web`),
      });
      const identity = await method.start(ctx, async (early) => void saved.push(early));
      assert.equal(identity.pid, 4242);
      assert.deepEqual(saved, [identity]);
    });
  });

  it("AC-263: a process that never becomes readable is reported and saves nothing", async () => {
    await withInstance(async ({ ctx, make }) => {
      const saved: ManagedIdentity[] = [];
      const method = make({
        settleMs: 80,
        spawnService: () => ({ pid: 4242, unref: () => undefined, exitCode: null, signalCode: null }),
        readProcessInfo: async () => null,
      });
      await assert.rejects(
        method.start(ctx, async (early) => void saved.push(early)),
        /did not start/,
      );
      assert.deepEqual(saved, []);
    });
  });

  it("AC-264: repeating setup adopts the listener that runs this profile's files and answers as Vikunja", async () => {
    await withInstance(async ({ ctx, binary, config, make }) => {
      const server = await listenAs(ctx.port, VIKUNJA_RELEASE.version);
      try {
        const method = make({
          loopbackListenerPid: async () => 777,
          readProcessInfo: async () => info(`${binary} --config ${config} web`),
        });
        const status = await method.identify(ctx, null);
        assert.deepEqual(status, {
          state: "owned-running",
          identity: { kind: "process", ref: binary, startedAt: STARTED_AT, configPath: config, pid: 777 },
        });
        // With the adopted identity recorded, the normal check agrees.
        assert.equal((await method.identify(ctx, status.state === "owned-running" ? status.identity : null)).state, "owned-running");
      } finally {
        await close(server);
      }
    });
  });

  it("AC-265 / AC-127: a foreign listener is refused", async () => {
    await withInstance(async ({ ctx, make }) => {
      const server = await listenAs(ctx.port, VIKUNJA_RELEASE.version);
      try {
        const method = make({ loopbackListenerPid: async () => 777, readProcessInfo: async () => info("/usr/bin/other-server --port 1") });
        const status = await method.identify(ctx, null);
        assert.equal(status.state, "ambiguous");
      } finally {
        await close(server);
      }
    });
  });

  it("AC-265 / AC-127: a listener started with another configuration is refused", async () => {
    await withInstance(async ({ ctx, binary, make }) => {
      const server = await listenAs(ctx.port, VIKUNJA_RELEASE.version);
      try {
        const method = make({
          loopbackListenerPid: async () => 777,
          readProcessInfo: async () => info(`${binary} --config /elsewhere/config.yml web`),
        });
        assert.equal((await method.identify(ctx, null)).state, "ambiguous");
      } finally {
        await close(server);
      }
    });
  });

  it("AC-265 / AC-127: the right files with another answer are refused", async () => {
    await withInstance(async ({ ctx, binary, config, make }) => {
      const server = await listenAs(ctx.port, "v0.0.1");
      try {
        const method = make({
          loopbackListenerPid: async () => 777,
          readProcessInfo: async () => info(`${binary} --config ${config} web`),
        });
        const status = await method.identify(ctx, null);
        assert.equal(status.state, "ambiguous");
      } finally {
        await close(server);
      }
    });
  });

  it("AC-265 / AC-127: a listener replaced during the check is refused", async () => {
    await withInstance(async ({ ctx, binary, config, make }) => {
      const server = await listenAs(ctx.port, VIKUNJA_RELEASE.version);
      try {
        const pids = [777, 888];
        const method = make({
          loopbackListenerPid: async () => pids.shift() ?? null,
          readProcessInfo: async () => info(`${binary} --config ${config} web`),
        });
        assert.equal((await method.identify(ctx, null)).state, "ambiguous");
      } finally {
        await close(server);
      }
    });
  });

  it("AC-265 / AC-127: a saved identity without a process ID is refused, not replaced", async () => {
    await withInstance(async ({ ctx, binary, config, make }) => {
      const server = await listenAs(ctx.port, VIKUNJA_RELEASE.version);
      try {
        const method = make({
          loopbackListenerPid: async () => 777,
          readProcessInfo: async () => info(`${binary} --config ${config} web`),
        });
        const damaged: ManagedIdentity = { kind: "process", ref: binary, startedAt: STARTED_AT, configPath: config };
        assert.equal((await method.identify(ctx, damaged)).state, "ambiguous");
      } finally {
        await close(server);
      }
    });
  });
});
