import * as assert from "node:assert/strict";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { runGitHubConnectCommand } from "../../src/commands/connect-github.js";
import type { AccessMode } from "../../src/domain/types.js";
import type { BoardUnderTest } from "./boards.js";
import { createDisposableHome, type DisposableHome } from "./disposable.js";
import { FakeGitHub, type FakeIssue, type FakeRepository } from "./fake-github.js";
import "./reroute-github.js";

/** Boards on GitHub Issues: a stand-in for every run, and a real repository on request. */

export const FAKE_TOKEN = "test-token-octo";

/** Environment for a CLI or MCP process that must talk to the stand-in. */
export function reroutedEnv(home: DisposableHome, github: FakeGitHub): NodeJS.ProcessEnv {
  const preload = pathToFileURL(path.resolve("dist-test/tests/helpers/reroute-github.js")).href;
  return { ...home.env, NODE_OPTIONS: `--import=${preload}`, FABER_TEST_GITHUB_URL: github.url };
}

export async function startFakeGitHub(): Promise<FakeGitHub> {
  const github = new FakeGitHub();
  await github.start();
  process.env["FABER_TEST_GITHUB_URL"] = github.url;
  return github;
}

export async function connectBoard(home: DisposableHome, repository: string, token: string, access: AccessMode = "write", projectKey = "BOARD") {
  return runGitHubConnectCommand({
    repository, readToken: async () => token, profileName: "dev", projectKey, access, createLabels: true, pathOptions: { env: home.env },
  });
}

export interface FakeBoard {
  readonly github: FakeGitHub;
  readonly repository: FakeRepository;
  readonly home: DisposableHome;
  readonly pathOptions: { readonly env: NodeJS.ProcessEnv };
  readonly issue: (fields?: Partial<FakeIssue>) => FakeIssue;
}

/** A connected board with write access on its own stand-in server. */
export async function withFakeBoard(run: (board: FakeBoard) => Promise<void>): Promise<void> {
  const github = await startFakeGitHub();
  const home = await createDisposableHome();
  try {
    const repository = github.addRepository("octo/my-board");
    github.tokens.set(FAKE_TOKEN, { login: "octo", repositories: ["octo/my-board"], canWrite: true });
    await connectBoard(home, "octo/my-board", FAKE_TOKEN);
    github.requests.length = 0;
    await run({
      github, repository, home, pathOptions: { env: reroutedEnv(home, github) }, issue: (fields) => github.addIssue(repository, fields),
    });
  } finally {
    await home.cleanup();
    await github.stop();
  }
}

let counter = 0;

export async function createFakeGitHubBoard(github: FakeGitHub): Promise<BoardUnderTest> {
  counter += 1;
  const name = `octo/suite-${counter}`;
  github.addRepository(name);
  github.tokens.set(FAKE_TOKEN, { login: "octo", repositories: github.repositories.map((entry) => entry.name), canWrite: true });
  const home = await createDisposableHome();
  await connectBoard(home, name, FAKE_TOKEN, "write", "SUITE");
  return {
    provider: "github", home: { ...home, env: reroutedEnv(home, github) }, projectKey: "SUITE", identity: "octo", cleanup: () => home.cleanup(),
  };
}

/** GitHub's issue lists showed a change 1 to 7 seconds late on 2026-12-24; a single issue is current at once. */
const LIST_LAG_MS = 15_000;

export interface LiveGitHub {
  readonly token: string;
  readonly repository: string;
}

/** A private repository used only for tests, with a fine-grained Issues token (GH-100). */
export function liveGitHub(): LiveGitHub | null {
  const token = process.env["FABER_BOARD_GITHUB_TEST_TOKEN"]?.trim() ?? "";
  const repository = process.env["FABER_BOARD_GITHUB_TEST_REPO"]?.trim() ?? "";
  return token === "" || repository === "" ? null : { token, repository };
}

export async function createLiveGitHubBoard({ token, repository }: LiveGitHub): Promise<BoardUnderTest> {
  delete process.env["FABER_TEST_GITHUB_URL"];
  const home = await createDisposableHome();
  const result = await connectBoard(home, repository, token, "write", "SUITE");
  return {
    provider: "github", home, projectKey: "SUITE", identity: result.identity, cleanup: () => home.cleanup(),
    settleLists: () => new Promise((resolve) => setTimeout(resolve, LIST_LAG_MS)),
  };
}

/** Remove every assignee, as a person can do on GitHub. */
export async function dropGitHubOwner(token: string, repository: string, key: string): Promise<void> {
  const response = await fetch(`https://api.github.com/repos/${repository}/issues/${key.slice(key.lastIndexOf("-") + 1)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: JSON.stringify({ assignees: [] }),
  });
  assert.equal(response.status, 200);
}
