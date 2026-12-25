import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { after, before, it } from "node:test";
import { suggestGitHubKey } from "../src/commands/connect-github.js";
import { runDoctorCommand } from "../src/commands/doctor.js";
import { runInitCommand } from "../src/commands/init.js";
import { loadCredential } from "../src/config/credentials.js";
import { resolveBoardPaths } from "../src/config/paths.js";
import { loadBoardConfig } from "../src/config/store.js";
import { BOARD_LABELS } from "../src/providers/github/labels.js";
import { parseRepository } from "../src/providers/github/repository.js";
import { runCli } from "./helpers/boards.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import type { FakeGitHub, FakeRepository } from "./helpers/fake-github.js";
import { connectBoard, reroutedEnv, startFakeGitHub } from "./helpers/github.js";
import { DOWN, noPty, runGuide } from "./helpers/guide.js";

/** Connecting and updating a GitHub repository (feature 07, FR-01, FR-02 and FR-04). */

const REPO = "octo/2026-board";
const PROVIDER = ["init", "--provider", "github", "--repo", REPO];
let github: FakeGitHub;

before(async () => {
  github = await startFakeGitHub();
});
after(() => github.stop());

interface Setup {
  readonly home: DisposableHome;
  readonly repository: FakeRepository;
  readonly run: (args: readonly string[], env?: NodeJS.ProcessEnv) => ReturnType<typeof runCli>;
  readonly profile: (name?: string) => Promise<Record<string, unknown> | undefined>;
}

async function withSetup(run: (setup: Setup) => Promise<void>): Promise<void> {
  github.repositories.length = 0;
  github.requests.length = 0;
  github.intercept = () => undefined;
  github.tokens.clear();
  const repository = github.addRepository(REPO);
  github.tokens.set("first-token", { login: "octo", repositories: [REPO], canWrite: true });
  github.tokens.set("second-token", { login: "second", repositories: [REPO], canWrite: true });
  const plain = await createDisposableHome();
  const home = { ...plain, env: reroutedEnv(plain, github) };
  delete home.env["FABER_BOARD_GITHUB_TOKEN"];
  try {
    await run({
      home, repository,
      run: (args, env = { FABER_BOARD_GITHUB_TOKEN: "first-token" }) => runCli(args, home, env),
      profile: async (name = "github") =>
        (await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile))?.profiles[name] as Record<string, unknown> | undefined,
    });
  } finally {
    await home.cleanup();
  }
}

it("GH-01, GH-03, GH-62: one command connects with read access and creates no label", async () => {
  await withSetup(async ({ home, repository, run, profile }) => {
    const done = await run(PROVIDER);
    assert.equal(done.exitCode, 0, done.stderr);
    assert.match(done.stdout, /Missing labels: .*stage:ideas/);
    assert.ok(!done.stdout.includes("first-token"));
    const config = await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile);
    assert.equal(config?.activeProfile, "github");
    const saved = (await profile())!;
    assert.deepEqual([saved["repository"], saved["remoteProjectId"], saved["access"], saved["identity"]], [REPO, repository.id, "read", "octo"]);
    assert.deepEqual(repository.labels, []);
    assert.deepEqual(github.writes(), []);
  });
});

it("GH-05: other GitHub tokens are not used", async () => {
  await withSetup(async ({ run }) => {
    const done = await run(PROVIDER, { GITHUB_TOKEN: "first-token", GH_TOKEN: "first-token" });
    assert.equal(done.exitCode, 1);
    assert.match(done.stderr, /FABER_BOARD_GITHUB_TOKEN/);
    assert.equal(github.requests.length, 0);
  });
});

it("GH-07, GH-08, GH-09, GH-12, GH-16, GH-17: a repository that cannot be used leaves the active board alone", async () => {
  await withSetup(async ({ home, repository, run, profile }) => {
    await runInitCommand({ profileName: "mine", pathOptions: { env: home.env } });
    const cases: readonly [() => void, RegExp][] = [
      [() => { github.tokens.get("first-token")!.repositories = []; }, /does not exist, or the token has no access/],
      [() => { repository.hasIssues = false; }, /Settings > General > Features > Issues/],
      [() => { repository.private = false; repository.visibility = "public"; }, /not a private repository/],
      [() => { repository.visibility = "internal"; }, /not a private repository/],
      [() => { github.tokens.clear(); }, /GitHub rejected the token/],
    ];
    for (const [breakIt, message] of cases) {
      Object.assign(repository, { hasIssues: true, private: true, visibility: "private" });
      github.tokens.set("first-token", { login: "octo", repositories: [REPO], canWrite: true });
      breakIt();
      const done = await run([...PROVIDER, "--access", "write", "--yes"]);
      assert.equal(done.exitCode, 1);
      assert.match(done.stderr, message);
      assert.equal(await profile(), undefined);
      assert.equal((await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile))?.activeProfile, "mine");
    }
    assert.deepEqual(repository.labels, []);
  });
});

it("GH-13: the suggested project key is always valid", () => {
  assert.equal(suggestGitHubKey("octo/my-board"), "MYBOARD");
  assert.equal(suggestGitHubKey("octo/2026-board"), "BOARD");
  assert.equal(suggestGitHubKey("octo/2026"), "GH");
  assert.equal(suggestGitHubKey("octo/a-very-long-repository-name").length, 16);
});

it("a repository of an account managed by a company is accepted", () => {
  assert.equal(parseRepository("alice_acme/board"), "alice_acme/board");
  assert.throws(() => parseRepository("_acme/board"), /Use owner\/name/);
});

it("--repo without the GitHub provider stops instead of setting up another board", async () => {
  await withSetup(async ({ home, run }) => {
    for (const provider of [[], ["--provider", "sqlite"]]) {
      const done = await run(["init", ...provider, "--repo", REPO, "--yes"]);
      assert.equal(done.exitCode, 1);
      assert.match(done.stderr, /Add --provider github/);
    }
    assert.equal(await loadBoardConfig(resolveBoardPaths({ env: home.env }).configFile), null);
  });
});

it("GH-14, GH-15: doctor names the repository and a missing label, and changes nothing", async () => {
  await withSetup(async ({ home, repository }) => {
    await connectBoard(home, REPO, "first-token");
    repository.labels = repository.labels.filter((label) => label !== "stage:ideas");
    github.requests.length = 0;
    const { checks } = await runDoctorCommand({ pathOptions: { env: home.env } });
    const message = (id: string) => checks.find((check) => check.id === id)!.message;
    assert.match(message("connectivity"), /"octo"; repository octo\/2026-board is private/);
    assert.match(message("labels"), /stage:ideas/);
    assert.ok(!repository.labels.includes("stage:ideas"));
    assert.deepEqual(github.writes(), []);
  });
});

it("GH-60, GH-61, GH-63: labels are created only with --yes and never in a preview", async () => {
  await withSetup(async ({ repository, run, profile }) => {
    const write = [...PROVIDER, "--access", "write"];
    const preview = await run([...write, "--yes", "--preview"]);
    assert.equal(preview.exitCode, 0, preview.stderr);
    assert.match(preview.stdout, /nothing is written/);
    const refused = await run(write);
    assert.equal(refused.exitCode, 1);
    for (const label of BOARD_LABELS) assert.ok(refused.stderr.includes(label), label);
    assert.deepEqual(repository.labels, []);
    assert.equal(await profile(), undefined);
    const done = await run([...write, "--yes"]);
    assert.equal(done.exitCode, 0, done.stderr);
    assert.deepEqual(repository.labels, [...BOARD_LABELS]);
    assert.equal((await profile())!["access"], "write");
  });
});

it("GH-64, GH-65: a failure while labels are created activates nothing and can be resumed", async () => {
  await withSetup(async ({ home, repository, run, profile }) => {
    const write = [...PROVIDER, "--access", "write", "--yes"];
    github.intercept = (_method, _path, body) => (body["name"] === BOARD_LABELS[3] ? { status: 422, body: { message: "Validation Failed" } } : undefined);
    const failed = await run(write);
    assert.equal(failed.exitCode, 1);
    assert.ok(failed.stderr.includes(BOARD_LABELS[2]!) && failed.stderr.includes("not activated"), failed.stderr);
    assert.equal(await profile(), undefined);
    await assert.rejects(() => fs.readdir(resolveBoardPaths({ env: home.env }).credentialsDir), { code: "ENOENT" });
    github.intercept = () => undefined;
    assert.equal((await run(write)).exitCode, 0);
    assert.deepEqual(repository.labels, [...BOARD_LABELS]);
  });
});

it("GH-102: the help lists no card command for GitHub only", async () => {
  await withSetup(async ({ run }) => {
    const lines = (await run(["--help"])).stdout.split("\n").filter((line) => /github/i.test(line));
    assert.ok(lines.length > 0);
    for (const line of lines) assert.ok(!/faber-board (?!init)/.test(line), line);
  });
});

it("GH-02, GH-04, GH-06, GH-59: the guide explains the token, names who can read and creates the labels", { skip: noPty }, async () => {
  await withSetup(async ({ home, repository, profile }) => {
    const result = await runGuide(home, [
      ["Where should", `${DOWN}${DOWN}\r`], ["owner/name", `https://github.com/${REPO}\r`], ["GitHub token", "wrong\r"], ["rejected the token", ""],
      ["GitHub token", "first-token\r"], ["Profile name", "\r"], ["Access", `${DOWN}\r`], ["Project key", "\r"],
      ["MCP clients to connect", "\r"], ["Apply this setup?", `${DOWN}\r`],
    ]);
    assert.equal(result.status, 0, result.output);
    const before = result.output.slice(0, result.output.indexOf("GitHub token"));
    assert.match(before, /fine-grained token/);
    assert.match(before, /only octo\/2026-board/);
    assert.match(before, /only Issues/);
    const plan = result.output.slice(0, result.output.indexOf("Apply this setup?"));
    assert.match(plan, /Everyone with access to the repository can read the cards/);
    assert.match(plan, /Labels to create +stage:ideas/);
    assert.ok(!result.output.includes("first-token"));
    assert.deepEqual(repository.labels, [...BOARD_LABELS]);
    assert.equal((await profile())!["projectKey"], "BOARD");
  });
});

it("GH-10, GH-11: a saved connection gets a new token, and the review shows both accounts", { skip: noPty }, async () => {
  await withSetup(async ({ home, profile }) => {
    await connectBoard(home, REPO, "first-token", "write", "KEEP");
    const before = (await profile("dev"))!;
    const update = (token: string, answer: string) => runGuide(home, [
      ["What do you want to do?", "\r"], ["What do you want to change?", `${DOWN}${DOWN}\r`], ["GitHub token", `${token}\r`],
      ["What do you want to change?", "\r"], ["Apply this setup?", answer],
    ]);
    const cancelled = await update("second-token", "\r");
    assert.match(cancelled.output, /Account: octo → second/);
    assert.deepEqual(await profile("dev"), before);

    github.tokens.set("renewed-token", github.tokens.get("first-token")!);
    const done = await update("renewed-token", `${DOWN}\r`);
    assert.equal(done.status, 0, done.output);
    const saved = (await profile("dev"))!;
    for (const field of ["repository", "remoteProjectId", "access", "projectKey", "identity"]) assert.equal(saved[field], before[field], field);
    const { credentialsDir } = resolveBoardPaths({ env: home.env });
    assert.equal(await loadCredential(credentialsDir, String(saved["credentialRef"])), "renewed-token");
    assert.equal((await fs.readdir(credentialsDir)).length, 1, "the replaced token is removed");
  });
});

it("a saved connection moves to another repository with its own key", { skip: noPty }, async () => {
  await withSetup(async ({ home, profile }) => {
    await connectBoard(home, REPO, "first-token", "read", "KEEP");
    const other = github.addRepository("octo/other");
    github.tokens.get("first-token")!.repositories.push("octo/other");
    const done = await runGuide(home, [
      ["What do you want to do?", "\r"], ["What do you want to change?", `${DOWN}\r`], ["owner/name", "octo/other\r"],
      ["What do you want to change?", "\r"], ["Apply this setup?", `${DOWN}\r`],
    ]);
    assert.equal(done.status, 0, done.output);
    assert.match(done.output, /Repository: octo\/2026-board → octo\/other/);
    const saved = (await profile("dev"))!;
    assert.deepEqual([saved["repository"], saved["remoteProjectId"], saved["projectKey"]], ["octo/other", other.id, "OTHER"]);
  });
});
