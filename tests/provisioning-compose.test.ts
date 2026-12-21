import * as assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { runDoctorCommand } from "../src/commands/doctor.js";
import { runInitCommand } from "../src/commands/init.js";
import { runAddCommand, runShowCommand } from "../src/commands/tasks.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { isBoardError } from "../src/domain/errors.js";
import { loginForBootstrap } from "../src/provisioning/bootstrap.js";
import { ComposeVikunjaMethod, composeProjectName, isLocalDockerEndpoint } from "../src/provisioning/compose.js";
import { runProvisionCommand, type ProvisionOptions } from "../src/provisioning/orchestrator.js";
import { currentPlatform, QUALIFIED_PLATFORMS, VIKUNJA_RELEASE } from "../src/provisioning/plans.js";
import { loadManagedRecord } from "../src/provisioning/state.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { freePort } from "./helpers/vikunja.js";

/**
 * Local Vikunja through Docker Compose (FR-12) on a real local engine with the pinned
 * image. Each test uses its own profile and Compose project and removes only the
 * containers and networks of that project.
 */

const execFileAsync = promisify(execFile);
const qualifiedHere = QUALIFIED_PLATFORMS["install-compose"].includes(currentPlatform());

async function docker(args: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const { stdout } = await execFileAsync("docker", args, { env, timeout: 120_000 });
  return stdout.trim();
}

async function engineReady(): Promise<string | null> {
  const probe = await new ComposeVikunjaMethod().preflight({
    profileName: `probe-${crypto.randomBytes(4).toString("hex")}`,
    instanceDir: "/nonexistent/faber-board-probe",
    port: 0,
    baseUrl: "http://127.0.0.1:0",
    platform: currentPlatform(),
  });
  return probe.available ? null : (probe.reason ?? "unavailable");
}

const engineGap = await engineReady().catch((err: unknown) => String(err));

function profile(): string {
  return `ct-${crypto.randomBytes(4).toString("hex")}`;
}

function opts(home: DisposableHome, name: string, port: number, method = new ComposeVikunjaMethod()): ProvisionOptions {
  return { methods: [method], access: "write", profileName: name, confirm: async () => true, port, setupTimeoutMs: 120_000, pathOptions: { env: home.env } };
}

async function withHome(name: string, fn: (home: DisposableHome) => Promise<void>): Promise<void> {
  const home = await createDisposableHome();
  try {
    const init = await runInitCommand({ profileName: "dev", access: "write", projectKey: "KEEP", pathOptions: { env: home.env } });
    assert.equal(init.preview, false);
    await fn(home);
  } finally {
    // Remove only this test's own project (its compose file lives in the disposable home).
    const compose = path.join(resolveBoardPaths({ env: home.env }).dataDir, "managed", name, "compose.yml");
    await docker(["compose", "--project-name", composeProjectName(name), "--file", compose, "down"]).catch(() => undefined);
    await home.cleanup();
  }
}

async function starterProjects(baseUrl: string, loginFile: string): Promise<number> {
  const login = JSON.parse(await fs.readFile(loginFile, "utf8")) as { username: string; password: string };
  const jwt = await loginForBootstrap(baseUrl, login.username, login.password);
  const res = await fetch(`${baseUrl}/api/v1/projects?per_page=50`, { headers: { Authorization: `Bearer ${jwt}` } });
  return ((await res.json()) as { identifier: string }[]).filter((p) => p.identifier === "BRD").length;
}

describe("Compose engine checks (FR-12, AC-94)", () => {
  it("recognizes only socket and named-pipe endpoints as local", () => {
    assert.equal(isLocalDockerEndpoint("unix:///var/run/docker.sock"), true);
    assert.equal(isLocalDockerEndpoint("npipe:////./pipe/docker_engine"), true);
    for (const remote of ["tcp://192.0.2.10:2375", "ssh://user@192.0.2.10", "https://192.0.2.10:2376"]) {
      assert.equal(isLocalDockerEndpoint(remote), false, remote);
    }
  });

  it(
    "AC-94: refuses a Docker context that targets another machine and creates nothing",
    { skip: engineGap === null ? false : `local engine unavailable: ${engineGap}` },
    async () => {
      const dockerConfig = await fs.mkdtemp(path.join(os.tmpdir(), "faber-board-docker-"));
      try {
      const env = { ...process.env, DOCKER_CONFIG: dockerConfig };
      // An isolated Docker config holds the remote context; the user's own config is not touched.
      await docker(["context", "create", "remote-test", "--docker", "host=ssh://board@192.0.2.10"], env);
      const cases: Array<[string, NodeJS.ProcessEnv]> = [
        ["remote context", { ...env, DOCKER_CONTEXT: "remote-test" }],
        ["remote DOCKER_HOST", { ...env, DOCKER_HOST: "tcp://192.0.2.10:2375" }],
      ];
      for (const [label, methodEnv] of cases) {
        const name = profile();
        await withHome(name, async (home) => {
          const port = await freePort();
          await assert.rejects(
            // Use a qualified platform so the remote check itself is exercised on any CI host.
            () => runProvisionCommand({ ...opts(home, name, port, new ComposeVikunjaMethod({ env: methodEnv })), platform: QUALIFIED_PLATFORMS["install-compose"][0] ?? "darwin-arm64" }),
            (err: unknown) => isBoardError(err) && err.code === "UNSUPPORTED_OPERATION" && /another machine/.test(err.message),
            label,
          );
          const paths = resolveBoardPaths({ env: home.env });
          assert.equal((await loadBoardConfig(paths.configFile))?.activeProfile, "dev");
          assert.equal(await loadManagedRecord(paths.stateDir, name), null);
          await assert.rejects(() => fs.access(path.join(paths.dataDir, "managed", name)));
        });
      }

      // A local socket with no engine behind it is refused too (AC-93).
      const missing = await new ComposeVikunjaMethod({ env: { ...process.env, DOCKER_HOST: `unix://${dockerConfig}/missing.sock` } }).preflight({
        profileName: profile(),
        instanceDir: "/nonexistent/faber-board-probe",
        port: 0,
        baseUrl: "http://127.0.0.1:0",
        platform: currentPlatform(),
      });
      assert.equal(missing.available, false);
      assert.match(missing.reason ?? "", /not running/);
      } finally {
        await fs.rm(dockerConfig, { recursive: true, force: true });
      }
    },
  );
});

describe(
  "Local Vikunja via Docker Compose on a real local engine (FR-12)",
  {
    skip:
      engineGap !== null
        ? `local engine unavailable: ${engineGap}`
        : !qualifiedHere
          ? `Compose installation is not qualified for ${currentPlatform()}`
          : false,
  },
  () => {
    it("AC-97 / AC-98 / AC-111 / AC-131: first access with scoped credentials on loopback only", async () => {
      const name = profile();
      await withHome(name, async (home) => {
        const result = await runProvisionCommand(opts(home, name, await freePort()));
        assert.equal(result.status, "ready");
        assert.ok(result.status === "ready");

        // AC-98: the only published port is bound to loopback.
        const container = `${composeProjectName(name)}-vikunja-1`;
        const bindings = JSON.parse(await docker(["inspect", "--format", "{{json .NetworkSettings.Ports}}", container])) as Record<
          string,
          { HostIp: string; HostPort: string }[] | null
        >;
        const published = Object.values(bindings).flatMap((b) => b ?? []);
        assert.ok(published.length > 0);
        for (const b of published) assert.equal(b.HostIp, "127.0.0.1");
        assert.equal(await docker(["inspect", "--format", "{{.HostConfig.RestartPolicy.Name}}", container]), "no");
        const repoDigests = await docker(["image", "inspect", "--format", "{{json .RepoDigests}}", VIKUNJA_RELEASE.composeImage]);
        assert.ok(repoDigests.includes(VIKUNJA_RELEASE.composeImage.split("@")[1] ?? "-"), "runs the pinned image digest");

        // AC-111: public signup is unavailable.
        const reg = await fetch(`${result.localUrl}/api/v1/register`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "visitor", email: "v@localhost.invalid", password: "Visitor-Password-1!" }),
        });
        assert.ok(reg.status === 404 || reg.status === 403);

        // Scoped API credentials: stored privately, never printed, and identify the account.
        const paths = resolveBoardPaths({ env: home.env });
        const config = await loadBoardConfig(paths.configFile);
        const prof = config?.profiles[name];
        assert.ok(prof !== undefined && prof.credentialRef !== undefined && prof.mode === "install-compose");
        const tokenFile = path.join(paths.credentialsDir, `${prof.credentialRef}.secret`);
        assert.equal((await fs.stat(tokenFile)).mode & 0o077, 0);
        const token = (await fs.readFile(tokenFile, "utf8")).trim();
        assert.ok(!JSON.stringify(result).includes(token));
        const me = await fetch(`${result.localUrl}/api/v1/user`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(((await me.json()) as { username: string }).username, "boardlocal");

        // Private storage in the instance directory, written as the current user.
        const rec = await loadManagedRecord(paths.stateDir, name);
        assert.ok(rec !== null);
        for (const file of [rec.instanceDir, path.join(rec.instanceDir, "compose.yml"), path.join(rec.instanceDir, "vikunja.env")]) {
          assert.equal((await fs.stat(file)).mode & 0o077, 0, `${file} is user-only`);
        }
        const db = await fs.stat(rec.storage.database);
        assert.equal(db.uid, process.getuid?.());

        // AC-97: starter project usable at once; AC-131: doctor names database and attachments.
        const card = await runAddCommand({ title: "Compose card", pathOptions: { env: home.env } });
        assert.equal((await runShowCommand({ cardKey: card.card.key, pathOptions: { env: home.env } })).card.stage, "backlog");
        const doctor = await runDoctorCommand({ pathOptions: { env: home.env } });
        const storage = doctor.checks.find((c) => c.id === "managed_storage");
        assert.ok(storage !== undefined && storage.status === "pass");
        assert.ok(storage.message.includes(result.storage.database) && storage.message.includes(result.storage.attachments));
        assert.equal(doctor.ok, true, JSON.stringify(doctor.checks));
      });
    });

    it("AC-100: a stopped stack restarts with its data and the same card key", async () => {
      const name = profile();
      await withHome(name, async (home) => {
        const port = await freePort();
        const first = await runProvisionCommand(opts(home, name, port));
        assert.ok(first.status === "ready");
        const key = (await runAddCommand({ title: "Survives restart", pathOptions: { env: home.env } })).card.key;
        const compose = path.join(first.plan.instanceDir, "compose.yml");
        await docker(["compose", "--project-name", composeProjectName(name), "--file", compose, "stop"]);

        const again = await runProvisionCommand(opts(home, name, port));
        assert.ok(again.status === "ready");
        assert.equal(again.reused, false, "the stopped stack was started again");
        assert.equal((await runShowCommand({ cardKey: key, pathOptions: { env: home.env } })).card.title, "Survives restart");
        assert.equal(await starterProjects(again.localUrl, again.loginFile), 1);
      });
    });

    it("AC-101: resumes an interrupted setup with exactly one starter project", async () => {
      const name = profile();
      await withHome(name, async (home) => {
        const port = await freePort();
        const realFetch = globalThis.fetch;
        let failed = false;
        globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
          const url = input instanceof Request ? input.url : String(input);
          if (!failed && init?.method === "PUT" && url.endsWith("/api/v1/tokens")) {
            failed = true;
            throw new TypeError("simulated interruption");
          }
          return realFetch(input, init);
        };
        try {
          await assert.rejects(
            () => runProvisionCommand(opts(home, name, port)),
            (err: unknown) => isBoardError(err) && /Resume with/.test(err.message) && /starter project BRD/.test(err.message),
          );
        } finally {
          globalThis.fetch = realFetch;
        }
        const paths = resolveBoardPaths({ env: home.env });
        assert.equal((await loadBoardConfig(paths.configFile))?.activeProfile, "dev", "not activated after the interruption");

        const retried = await runProvisionCommand(opts(home, name, port));
        assert.ok(retried.status === "ready");
        assert.equal(retried.reused, true);
        assert.equal(await starterProjects(retried.localUrl, retried.loginFile), 1);
      });
    });

    it("AC-107: never takes over a same-named Compose project, on first setup or on repeat", async () => {
      const name = profile();
      const project = composeProjectName(name);
      const foreignNames: string[] = [];
      const addForeign = async (suffix: string): Promise<string> => {
        const cname = `${project}-foreign-${suffix}`;
        foreignNames.push(cname);
        return docker(["create", "--name", cname, "--label", `com.docker.compose.project=${project}`, VIKUNJA_RELEASE.composeImage, "version"]);
      };
      try {
        await withHome(name, async (home) => {
          const port = await freePort();
          // First setup: a container from someone else already uses the project name.
          const first = await addForeign("a");
          await assert.rejects(
            () => runProvisionCommand(opts(home, name, port)),
            (err: unknown) => isBoardError(err) && /already exists and was not created by this setup/.test(err.message),
          );
          assert.equal(await docker(["inspect", "--format", "{{.Id}} {{.State.Status}}", first]), `${first} created`, "untouched");
          await docker(["rm", foreignNames.shift() ?? ""]);

          // Repeat setup: an unverifiable container joined the managed project after a stop.
          const ready = await runProvisionCommand(opts(home, name, port));
          assert.ok(ready.status === "ready");
          await docker(["compose", "--project-name", project, "--file", path.join(ready.plan.instanceDir, "compose.yml"), "stop"]);
          const second = await addForeign("b");
          await assert.rejects(
            () => runProvisionCommand(opts(home, name, port)),
            (err: unknown) => isBoardError(err) && err.code === "CONFLICT" && /did not create/.test(err.message),
          );
          assert.equal(await docker(["inspect", "--format", "{{.Id}} {{.State.Status}}", second]), `${second} created`, "untouched");
          const ours = await docker(["inspect", "--format", "{{.State.Status}}", `${project}-vikunja-1`]);
          assert.equal(ours, "exited", "the managed stack was not started next to an unverified container");
        });
      } finally {
        for (const cname of foreignNames) await docker(["rm", cname]).catch(() => undefined);
      }
    });
  },
);
