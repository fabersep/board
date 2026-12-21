import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import { describe, it } from "node:test";
import { runDoctorCommand } from "../src/commands/doctor.js";
import { runInitCommand } from "../src/commands/init.js";
import { createDefaultProvider, runAddCommand, runListCommand, runShowCommand } from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { loginForBootstrap } from "../src/provisioning/bootstrap.js";
import { runProvisionCommand, type ProvisionOptions } from "../src/provisioning/orchestrator.js";
import { loadManagedRecord } from "../src/provisioning/state.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { HarnessMethod } from "./helpers/install-methods.js";
import { freePort, resolveVikunjaArchive } from "./helpers/vikunja.js";

/**
 * Shared provisioning against the real pinned Vikunja v2.9.1 binary through a fixture
 * method (no Docker): bootstrap, privacy, resume, reuse and diagnostics (FR-12).
 */

const archive = resolveVikunjaArchive();

async function withHome(fn: (home: DisposableHome) => Promise<void>): Promise<void> {
  const home = await createDisposableHome();
  try {
    const init = await runInitCommand({ profileName: "dev", access: "write", projectKey: "KEEP", pathOptions: { env: home.env } });
    assert.equal(init.preview, false);
    await fn(home);
  } finally {
    await home.cleanup();
  }
}

function fixtureTasks(home: DisposableHome) {
  const providerFactory: NonNullable<Parameters<typeof runListCommand>[0]>["providerFactory"] =
    (profile, readOnly, paths) => createDefaultProvider({ ...profile, mode: "connect" }, readOnly, paths);
  return { pathOptions: { env: home.env }, providerFactory };
}

function opts(home: DisposableHome, method: HarnessMethod, port: number): ProvisionOptions {
  return { methods: [method], access: "write", confirm: async () => true, port, setupTimeoutMs: 30_000, pathOptions: { env: home.env } };
}

async function countStarterProjects(baseUrl: string, loginFile: string): Promise<number> {
  const login = JSON.parse(await fs.readFile(loginFile, "utf8")) as { username: string; password: string };
  const jwt = await loginForBootstrap(baseUrl, login.username, login.password);
  const res = await fetch(`${baseUrl}/api/v1/projects?per_page=50`, { headers: { Authorization: `Bearer ${jwt}` } });
  return ((await res.json()) as { identifier: string }[]).filter((p) => p.identifier === "BRD").length;
}

describe(
  "Shared local provisioning on a real Vikunja v2.9.1 (fixture native method)",
  { skip: archive === null ? "pinned Vikunja archive not found (set FABER_BOARD_VIKUNJA_ARCHIVE)" : false },
  () => {
    it("AC-97 / AC-111 / AC-130 / AC-131: bootstraps a usable private board without manual steps or leaked secrets", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const method = new HarnessMethod({ archive });
        try {
          const result = await runProvisionCommand(opts(home, method, await freePort()));
          assert.equal(result.status, "ready");
          assert.ok(result.status === "ready");

          // AC-130: only the current user can read the initial credentials file.
          const stat = await fs.stat(result.loginFile);
          assert.equal(stat.mode & 0o077, 0);
          const login = JSON.parse(await fs.readFile(result.loginFile, "utf8")) as { password: string };
          const paths = resolveBoardPaths({ env: home.env });
          const config = await loadBoardConfig(paths.configFile);
          const profile = config?.profiles["local-vikunja"];
          assert.ok(profile !== undefined && profile.credentialRef !== undefined);
          const token = (await fs.readFile(`${paths.credentialsDir}/${profile.credentialRef}.secret`, "utf8")).trim();
          const output = JSON.stringify(result);
          assert.ok(!output.includes(login.password), "the password never appears in setup output");
          assert.ok(!output.includes(token), "the scoped token never appears in setup output");
          assert.ok(!JSON.stringify(config).includes(token));

          // AC-97: authenticated starter project usable immediately.
          assert.equal(config?.activeProfile, "local-vikunja");
          assert.equal(profile.mode, "install-native");
          const card = await runAddCommand({ title: "First managed card", ...fixtureTasks(home) });
          assert.equal((await runShowCommand({ cardKey: card.card.key, ...fixtureTasks(home) })).card.stage, "backlog");
          // AC-111: registration verified closed by the orchestrator; check again directly.
          const reg = await fetch(`${result.localUrl}/api/v1/register`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username: "visitor", email: "v@localhost.invalid", password: "Visitor-Password-1!" }),
          });
          assert.ok(reg.status === 404 || reg.status === 403);

          // AC-131: doctor names the managed database and attachment locations.
          const doctor = await runDoctorCommand({ pathOptions: { env: home.env } });
          const storage = doctor.checks.find((c) => c.id === "managed_storage");
          assert.ok(storage !== undefined && storage.status === "pass");
          assert.ok(storage.message.includes(result.storage.database));
          assert.ok(storage.message.includes(result.storage.attachments));
          assert.notEqual(doctor.checks.find((c) => c.id === "managed_service")?.status, "pass", "fixture is not taken for a shipped installation");
        } finally {
          await method.stop();
        }
      });
    });

    it("AC-22 / AC-100: defaults to read, preserves access and uses the saved board on resume", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const method = new HarnessMethod({ archive });
        try {
          const port = await freePort();
          const { access: _write, ...options } = opts(home, method, port);
          const preview = await runProvisionCommand({ ...options, preview: true });
          assert.equal(preview.plan.access, "read");
          const first = await runProvisionCommand(options);
          assert.ok(first.status === "ready");
          const paths = resolveBoardPaths(options.pathOptions);
          const profile = (await loadBoardConfig(paths.configFile))?.profiles["local-vikunja"];
          assert.equal(profile?.access, "read");
          const login = JSON.parse(await fs.readFile(first.loginFile, "utf8")) as { username: string; password: string };
          const jwt = await loginForBootstrap(first.localUrl, login.username, login.password);
          const rename = await fetch(`${first.localUrl}/api/v1/projects/${profile?.remoteProjectId}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
            body: JSON.stringify({ title: "Renamed Board", identifier: "WORK" }),
          });
          assert.equal(rename.status, 200);
          await fs.writeFile(first.loginFile, JSON.stringify({ ...login, password: "outdated-test-password" }));
          const resumed = await runProvisionCommand(options);
          assert.ok(resumed.status === "ready" && resumed.reused);
          const updated = (await loadBoardConfig(paths.configFile))?.profiles["local-vikunja"];
          assert.equal(updated?.remoteProjectId, profile?.remoteProjectId);
          assert.equal(updated?.remoteViewId, profile?.remoteViewId);
          assert.equal(updated?.access, "read");
        } finally {
          await method.stop();
        }
      });
    });

    it("FR-12: an interrupted first-account write is rechecked before resume", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        let accountCalls = 0;
        class InterruptedMethod extends HarnessMethod {
          public override async createFirstAccount(...args: Parameters<HarnessMethod["createFirstAccount"]>): Promise<void> {
            accountCalls++;
            await super.createFirstAccount(...args);
            throw new Error("Interrupted after saving the account");
          }
        }
        const method = new InterruptedMethod({ archive });
        try {
          const options = opts(home, method, await freePort());
          await assert.rejects(() => runProvisionCommand(options), /Interrupted after saving the account/);
          assert.equal((await runProvisionCommand(options)).status, "ready");
          assert.equal(accountCalls, 1);
        } finally {
          await method.stop();
        }
      });
    });

    it("AC-101: resumes after a failure following project creation with exactly one starter project", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        const failing = new HarnessMethod({ archive, failOnce: (method, path) => method === "PUT" && path === "/api/v1/tokens" });
        try {
          await assert.rejects(
            () => runProvisionCommand(opts(home, failing, port)),
            (err: unknown) => isBoardError(err) && /Resume with/.test(err.message) && /starter project BRD/.test(err.message),
          );
          const paths = resolveBoardPaths({ env: home.env });
          assert.equal((await loadBoardConfig(paths.configFile))?.activeProfile, "dev", "not activated after the failure");
          const record = await loadManagedRecord(paths.stateDir, "local-vikunja");
          assert.equal(record?.steps.bootstrapped, true);

          // Retry with the same method instance (the instance is still running).
          const retried = await runProvisionCommand(opts(home, failing, port));
          assert.equal(retried.status, "ready");
          assert.ok(retried.status === "ready");
          assert.equal(retried.reused, true);
          assert.equal(await countStarterProjects(retried.localUrl, retried.loginFile), 1);
        } finally {
          await failing.stop();
        }
      });
    });

    it("AC-100 / AC-107: reuses a stopped instance's data under the same key and refuses a foreign service on its port", async () => {
      assert.ok(archive !== null);
      await withHome(async (home) => {
        const port = await freePort();
        const first = new HarnessMethod({ archive });
        let key = "";
        try {
          const ready = await runProvisionCommand(opts(home, first, port));
          assert.equal(ready.status, "ready");
          key = (await runAddCommand({ title: "Survives restart", ...fixtureTasks(home) })).card.key;
        } finally {
          await first.stop();
        }

        // AC-107: an unrelated service now holds the port; Board must not touch it.
        const foreign = http.createServer((_req, res) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end('{"version":"someone else"}');
        });
        await new Promise<void>((resolve) => foreign.listen(port, "127.0.0.1", resolve));
        try {
          await assert.rejects(
            () => runProvisionCommand(opts(home, new HarnessMethod({ archive }), port)),
            (err: unknown) => isBoardError(err) && err.code === "CONFLICT" && /used by another service/.test(err.message),
          );
          const still = await fetch(`http://127.0.0.1:${port}/`);
          assert.equal(still.status, 200, "the unrelated service keeps running");
        } finally {
          foreign.closeAllConnections();
          await new Promise<void>((resolve) => foreign.close(() => resolve()));
        }

        // AC-100: repeat setup starts the same stopped instance; the card keeps its key.
        const second = new HarnessMethod({ archive });
        try {
          const again = await runProvisionCommand(opts(home, second, port));
          assert.equal(again.status, "ready");
          assert.ok(again.status === "ready" && again.created.length > 0);
          const shown = await runShowCommand({ cardKey: key, ...fixtureTasks(home) });
          assert.equal(shown.card.title, "Survives restart");
          const listed = await runListCommand(fixtureTasks(home));
          assert.deepEqual(listed.cards.map((c) => c.key), [key], "no duplicate or empty replacement instance");
          assert.equal(await countStarterProjects(again.localUrl, again.loginFile), 1);
        } finally {
          await second.stop();
        }
      });
    });
  },
);
