import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";
import { BLOCK_END, BLOCK_START } from "../src/pins/block.js";
import { DEFAULT_PIN_IDS, PIN_IDS, PIN_TEXT_LIMIT, PINS } from "../src/pins/catalog.js";
import { applyPins, openGlobalPins, openRepositoryPins, planEntries, planGlobalPins, refreshCommand } from "../src/pins/files.js";
import { CANONICAL_STAGES } from "../src/domain/types.js";
import { runCli } from "./helpers/boards.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";
import { McpTestClient } from "./helpers/mcp-client.js";

/** Workflow pins outside guided setup (Feature 06). Every home is disposable. */

interface Fixture {
  readonly home: DisposableHome;
  readonly claude: string;
  readonly codex: string;
  readonly repo: string;
  readonly run: (...args: string[]) => ReturnType<typeof runCli>;
}

const read = (file: string) => fs.readFile(file, "utf8");
const ids = (text: string) => [...text.matchAll(/^- \[([a-z-]+)\]/gm)].map((match) => match[1]);
const missing = (file: string) => assert.rejects(() => fs.lstat(file), { code: "ENOENT" });

/** A home where Claude Code and Codex use Board, with a Git repository next to it. */
async function withTools(fn: (fixture: Fixture) => Promise<void>, clients = ["claude-code", "codex"]): Promise<void> {
  const home = await createDisposableHome();
  const root = await fs.realpath(home.rootDir);
  const repo = path.join(root, "repo");
  const run = (...args: string[]) => runCli(args, home);
  try {
    await fs.mkdir(path.join(repo, ".git"), { recursive: true });
    const init = await run("init", "--access", "write", ...clients.flatMap((client) => ["--mcp-client", client]));
    assert.equal(init.exitCode, 0, init.stderr);
    await fn({ home, repo, run, claude: path.join(home.rootDir, ".claude", "CLAUDE.md"), codex: path.join(home.rootDir, ".codex", "AGENTS.md") });
  } finally {
    await home.cleanup();
  }
}

async function put(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

async function ok(result: ReturnType<typeof runCli>): Promise<string> {
  const { stdout, stderr, exitCode } = await result;
  assert.equal(exitCode, 0, stderr + stdout);
  return stdout;
}

describe("Pin texts and instruction files (FR-01, FR-02)", () => {
  it("PIN-07: every pin is short, and the approved spec holds the same texts", async () => {
    const spec = await read(path.resolve("docs/features/06-workflow-pins/prd.md"));
    for (const pin of PINS) {
      assert.ok(pin.text.length <= PIN_TEXT_LIMIT, pin.id);
      assert.ok(spec.includes(`| \`${pin.id}\` | ${pin.text} |`), pin.id);
    }
    assert.deepEqual(DEFAULT_PIN_IDS, ["start", "pause", "finish", "waiting", "close", "epic"]);
  });

  it("PIN-08, PIN-09, PIN-12: one block is added, repeated without effect and removed byte for byte", async () => {
    await withTools(async ({ claude, run }) => {
      const other = "<!-- other:start -->\nTheir rule\n<!-- other:end -->";
      for (const text of [`# Mine\n\n${other}\n`, `# Mine\r\n${other.replaceAll("\n", "\r\n")}\r\n`, "no final line ending", "\uFEFF# Mark\n\n\n", ""]) {
        await put(claude, text);
        await ok(run("pins", "on", "start", "close", "--client", "claude-code"));
        const added = await read(claude);
        assert.ok(added.startsWith(text));
        assert.equal(added.split(BLOCK_START).length, 2);
        assert.deepEqual(ids(added), ["start", "close"]);
        if (text.includes("\r\n")) assert.ok(!/[^\r]\n/.test(added), "line endings match the file");
        await ok(run("pins", "on", "close", "--client", "claude-code"));
        assert.equal(await read(claude), added);
        await ok(run("pins", "off", "start", "close", "--client", "claude-code"));
        assert.equal(await read(claude), text);
      }
    });
  });

  it("PIN-09, PIN-13: markers quoted in a sentence are the user's own text", async () => {
    await withTools(async ({ claude, run }) => {
      const text = `The block runs from \`${BLOCK_START}\` over my own words to \`${BLOCK_END}\`.\n`;
      await put(claude, text);
      await ok(run("pins", "on", "start", "--client", "claude-code"));
      assert.ok((await read(claude)).startsWith(text));
      await ok(run("pins", "off", "start", "--client", "claude-code"));
      assert.equal(await read(claude), text);
    });
  });

  it("FR-02: an existing file keeps its mode", { skip: process.platform === "win32" }, async () => {
    await withTools(async ({ claude, run }) => {
      await put(claude, "mine\n");
      await fs.chmod(claude, 0o666);
      await ok(run("pins", "on", "start", "--client", "claude-code"));
      assert.equal((await fs.stat(claude)).mode & 0o777, 0o666);
    });
  });

  it("FR-02: a link or folder that changed after the plan is not followed", { skip: process.platform === "win32" }, async () => {
    await withTools(async ({ home, claude, repo }) => {
      const [first, second] = [path.join(home.rootDir, "first.md"), path.join(home.rootDir, "second.md")];
      for (const file of [first, second]) await put(file, "same\n");
      await fs.mkdir(path.dirname(claude), { recursive: true });
      await fs.symlink(first, claude);
      const plan = planGlobalPins(await openGlobalPins("claude-code", { env: home.env }), ["start"]);
      await fs.rm(claude);
      await fs.symlink(second, claude);
      assert.match((await applyPins(plan)).error ?? "", /now leads to another file/);
      for (const file of [first, second]) assert.equal(await read(file), "same\n");

      const outside = path.join(home.rootDir, "outside");
      await fs.mkdir(outside);
      const repoPlan = planEntries(await openRepositoryPins(repo), ["start"], "on");
      await fs.rename(repo, `${repo}-old`);
      await fs.symlink(outside, repo);
      assert.equal((await applyPins(repoPlan)).status, "failed");
      assert.deepEqual(await fs.readdir(outside), []);
    });
  });

  it("PIN-10, PIN-11: a missing file is created with only the block, which goes with its last pin", async () => {
    await withTools(async ({ claude, run }) => {
      await ok(run("pins", "on", "start", "--client", "claude-code"));
      const text = await read(claude);
      assert.ok(text.startsWith(BLOCK_START) && text.trimEnd().endsWith(BLOCK_END));
      await ok(run("pins", "off", "start", "--client", "claude-code"));
      assert.equal(await read(claude), "");
    });
  });

  it("PIN-13, PIN-14, PIN-52: a damaged block is left alone while the other tool is updated", async () => {
    await withTools(async ({ claude, codex, run }) => {
      const block = `${BLOCK_START}\n- [start] x\n${BLOCK_END}\n`;
      for (const damaged of [`mine\n${BLOCK_START}\n- [start] x\n`, `mine\n${BLOCK_END}\n`, block + block, `${BLOCK_END}\n${BLOCK_START}\n`]) {
        await put(codex, damaged);
        const result = await run("pins", "on", "next");
        assert.equal(result.exitCode, 1);
        assert.ok(result.stdout.includes(codex) && result.stdout.includes("Retry with: faber-board pins on next --client codex"), result.stdout);
        assert.equal(await read(codex), damaged);
        assert.deepEqual(ids(await read(claude)), ["next"]);
      }
      const listed = await ok(run("pins"));
      assert.match(listed, /Codex: The Board pins block in .* is damaged/);
      assert.match(await ok(run("doctor")), /\[WARN\] Workflow pins: .*damaged/);
    });
  });

  it("PIN-14: a file that cannot be written is named with a retry command", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
    await withTools(async ({ claude, codex, run }) => {
      await put(codex, "mine\n");
      await fs.chmod(path.dirname(codex), 0o500);
      const result = await run("pins", "on", "next");
      await fs.chmod(path.dirname(codex), 0o700);
      assert.equal(result.exitCode, 1);
      assert.ok(result.stdout.includes(`failed for ${codex}`) && result.stdout.includes("--client codex"), result.stdout);
      assert.equal(await read(codex), "mine\n");
      assert.deepEqual(ids(await read(claude)), ["next"]);
    });
  });

  it("PIN-53: a change made by another program is kept", async () => {
    await withTools(async ({ home, claude }) => {
      await put(claude, "before\n");
      const plan = planGlobalPins(await openGlobalPins("claude-code", { env: home.env }), ["start"]);
      await put(claude, "changed by another program\n");
      const outcome = await applyPins(plan);
      assert.equal(outcome.status, "failed");
      assert.match(outcome.error ?? "", /changed while Board was updating it/);
      assert.equal(await read(claude), "changed by another program\n");
    });
  });

  it("PIN-54: a custom Codex folder is used", async () => {
    const home = await createDisposableHome();
    try {
      home.env["CODEX_HOME"] = path.join(home.rootDir, "custom");
      await ok(runCli(["init", "--access", "write", "--mcp-client", "codex"], home));
      await ok(runCli(["pins", "on", "start"], home));
      assert.deepEqual(ids(await read(path.join(home.rootDir, "custom", "AGENTS.md"))), ["start"]);
      await missing(path.join(home.rootDir, ".codex"));
    } finally {
      await home.cleanup();
    }
  });

  it("FR-02: links are followed, also when two tools share one file, and other text encodings are refused", { skip: process.platform === "win32" }, async () => {
    await withTools(async ({ claude, codex, run }) => {
      await put(claude, "shared\n");
      await fs.symlink(claude, codex);
      await ok(run("pins", "on", "start"));
      assert.ok((await fs.lstat(codex)).isSymbolicLink());
      assert.equal((await read(claude)).split(BLOCK_START).length, 2);
      await ok(run("pins", "off", "all"));
      assert.equal(await read(claude), "shared\n");

      const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
      await fs.writeFile(claude, latin);
      const refused = await run("pins", "on", "start", "--client", "claude-code");
      assert.equal(refused.exitCode, 1);
      assert.deepEqual(await fs.readFile(claude), latin);
    });
  });
});

describe("Pins in scripted setup (FR-03)", () => {
  it("PIN-21: a script without --pins writes and reports none", async () => {
    const home = await createDisposableHome();
    try {
      const args = ["init", "--access", "write", "--mcp-client", "claude-code"];
      assert.doesNotMatch(await ok(runCli(args, home)), /\bpins\b/i);
      assert.ok(!("pins" in (JSON.parse(await ok(runCli([...args, "--json"], home))) as object)));
      await missing(path.join(home.rootDir, ".claude"));
    } finally {
      await home.cleanup();
    }
  });

  it("PIN-22, PIN-23: --pins sets the pins of the named tool and is refused without one", async () => {
    const home = await createDisposableHome();
    const claude = path.join(home.rootDir, ".claude", "CLAUDE.md");
    const init = (...args: string[]) => runCli(["init", "--access", "write", ...args], home);
    try {
      const refused = await init("--pins", "default");
      assert.equal(refused.exitCode, 1);
      assert.match(refused.stderr, /--mcp-client/);
      assert.equal((await init("--mcp-client", "claude-code", "--pins", "strict")).exitCode, 1);
      assert.match(await ok(init("--mcp-client", "claude-code", "--pins", "default", "--preview")), /Workflow pins: Claude Code: would change/);
      assert.deepEqual(await fs.readdir(home.rootDir), []);

      await ok(init("--mcp-client", "claude-code", "--pins", "default"));
      assert.deepEqual(ids(await read(claude)), DEFAULT_PIN_IDS);
      const json = JSON.parse(await ok(init("--mcp-client", "claude-code", "--pins", "start,next", "--json"))) as { pins: { on: string[] }[] };
      assert.deepEqual(json.pins[0]?.on, ["start", "next"]);
      assert.deepEqual(ids(await read(claude)), ["start", "next"]);
      await ok(init("--mcp-client", "claude-code", "--pins", "none"));
      assert.equal(await read(claude), "");
    } finally {
      await home.cleanup();
    }
  });
});

describe("The pins command (FR-04)", () => {
  it("PIN-24, PIN-59, PIN-60: the list shows text and state per tool, also as JSON", async () => {
    await withTools(async ({ codex, run }) => {
      await ok(run("pins", "on", "start", "--client", "claude-code"));
      await missing(codex);
      const text = await ok(run("pins"));
      assert.ok(text.includes(PINS[0]!.text));
      assert.match(text, /start .*\n  Claude Code: on, Codex: off\n/);
      assert.match(text, /Claude Code: block of \d+ characters/);
      const json = JSON.parse(await ok(run("pins", "--json"))) as { pins: { id: string; text: string; state: Record<string, string> }[] };
      assert.deepEqual(json.pins.map((pin) => pin.id), PIN_IDS);
      assert.deepEqual(json.pins.map((pin) => pin.text), PINS.map((pin) => pin.text));
      assert.deepEqual(json.pins[0]?.state, { "claude-code": "on", codex: "off" });
    });
  });

  it("PIN-25, PIN-26: a pin turns on in every tool that uses Board, after a preview that writes nothing", async () => {
    await withTools(async ({ home, claude, codex, run }) => {
      const preview = await ok(run("pins", "on", "next", "--preview"));
      assert.ok(preview.includes(claude) && preview.includes(`+ - [next] ${PINS.find((pin) => pin.id === "next")!.text}`));
      await missing(claude);
      await ok(run("pins", "on", "next"));
      for (const file of [claude, codex]) assert.deepEqual(ids(await read(file)), ["next"]);
      await missing(path.join(home.rootDir, ".gemini"));
      await ok(run("pins", "off", "all"));
      for (const file of [claude, codex]) assert.equal(await read(file), "");
    });
  });

  it("PIN-27, PIN-28, PIN-57, PIN-58: a repository overrides single pins until they are reset", async () => {
    await withTools(async ({ repo, run }) => {
      const agents = path.join(repo, "AGENTS.md");
      await put(agents, "# Project\n");
      await fs.mkdir(path.join(repo, "src"));
      await ok(run("pins", "on", "default"));
      await ok(run("pins", "off", "close", "--repo", path.join(repo, "src")));
      const off = await read(agents);
      assert.match(off, /- \[close\] The global Board pin `close` does not apply in this repository\./);
      await ok(run("pins", "off", "close", "--repo", repo));
      assert.equal(await read(agents), off);

      const listed = JSON.parse(await ok(run("pins", "--repo", repo, "--json"))) as { pins: { id: string; repository: { entry: string | null; state: Record<string, string> } }[] };
      const effective = (id: string) => listed.pins.find((pin) => pin.id === id)?.repository;
      assert.deepEqual(effective("close"), { entry: "off", state: { "claude-code": "off", codex: "off" } });
      assert.deepEqual(effective("start"), { entry: null, state: { "claude-code": "on", codex: "on" } });

      await ok(run("pins", "on", "next", "--repo", repo));
      assert.deepEqual(ids(await read(agents)), ["close", "next"]);
      await ok(run("pins", "reset", "all", "--repo", repo));
      assert.equal(await read(agents), "# Project\n");
      assert.equal((await run("pins", "reset", "all")).exitCode, 1);
      assert.equal((await run("pins", "on", "next", "--repo", repo, "--client", "codex")).exitCode, 1);
    });
  });

  it("PIN-29: the missing import is named until CLAUDE.md reads AGENTS.md", async () => {
    await withTools(async ({ repo, run }) => {
      assert.match(await ok(run("pins", "on", "next", "--repo", repo)), /Add this line to .*CLAUDE\.md:\n@AGENTS\.md/);
      await put(path.join(repo, "CLAUDE.md"), "See `@AGENTS.md`.\n");
      assert.match(await ok(run("pins", "on", "next", "--repo", repo)), /Add this line/);
      await put(path.join(repo, "CLAUDE.md"), "Rules:\n@AGENTS.md\n");
      assert.doesNotMatch(await ok(run("pins", "on", "next", "--repo", repo)), /Add this line/);
    });
  });

  it("PIN-29: a CLAUDE.md that cannot be read does not hide the finished write", { skip: process.platform === "win32" }, async () => {
    await withTools(async ({ repo, run }) => {
      await fs.symlink("CLAUDE.md", path.join(repo, "CLAUDE.md"));
      assert.match(await ok(run("pins", "on", "next", "--repo", repo)), /Repository: changed/);
    });
  });

  it("PIN-32: the refresh command cannot run anything from the repository's path", { skip: process.platform === "win32" }, async () => {
    await withTools(async ({ home }) => {
      const repo = path.join(await fs.realpath(home.rootDir), "it's $(touch pwned) `touch pwned`");
      await put(path.join(repo, "AGENTS.md"), `${BLOCK_START}\n- [start] old text\n${BLOCK_END}\n`);
      const command = refreshCommand(await openRepositoryPins(repo));
      assert.ok(command);
      const seen = execFileSync("sh", ["-c", `printf '%s\\n' ${command}`], { cwd: home.rootDir, encoding: "utf8" });
      assert.equal(seen.trimEnd().split("\n").at(-1), repo);
      await missing(path.join(home.rootDir, "pwned"));
    });
  });

  it("PIN-30, PIN-31: an unknown pin and a folder outside Git are refused before any change", async () => {
    await withTools(async ({ home, claude, run }) => {
      const unknown = await run("pins", "on", "start", "strict");
      assert.equal(unknown.exitCode, 1);
      for (const id of PIN_IDS) assert.ok(unknown.stderr.includes(id));
      await missing(claude);
      const plain = path.join(home.rootDir, "plain");
      await fs.mkdir(plain);
      const outside = await run("pins", "on", "start", "--repo", plain);
      assert.equal(outside.exitCode, 1);
      assert.match(outside.stderr, /Git repository/);
      assert.deepEqual(await fs.readdir(plain), []);
    });
  });

  it("PIN-32: old text is reported with a command that refreshes it", async () => {
    await withTools(async ({ claude, run }) => {
      await ok(run("pins", "on", "start", "close"));
      const current = await read(claude);
      await put(claude, current.replace(/@fabersep\/board [^)]+/, "@fabersep/board 0.0.1"));
      assert.match(await ok(run("doctor")), /\[PASS\] Workflow pins: claude-code: 2 of 10 on/);
      await put(claude, current.replace("read the card", "look at the card"));
      const report = await ok(run("doctor"));
      const command = /\[WARN\] Workflow pins: claude-code: old pin text\. Refresh it with `faber-board ([^`]+)`/.exec(report)?.[1];
      assert.ok(command, report);
      assert.ok((await ok(run("pins"))).includes(command));
      await ok(run(...command.split(" ")));
      assert.equal(await read(claude), current);
    });
  });

  it("FR-04: a tool without Board is refused, except to clean up its pins", async () => {
    await withTools(async ({ home, claude, codex, run }) => {
      assert.match((await run("pins", "on", "start", "--client", "antigravity")).stderr, /not registered in antigravity/);
      await ok(run("pins", "on", "start"));
      await fs.rm(path.join(home.rootDir, ".claude.json"));
      await ok(run("pins", "off", "all", "--client", "claude-code"));
      assert.equal(await read(claude), "");
      assert.deepEqual(ids(await read(codex)), ["start"]);
    });
  });
});

describe("Server texts (FR-06)", () => {
  it("PIN-38, PIN-39: the server explains every stage and holds no rule from a pin", async () => {
    await withTools(async ({ home }) => {
      const client = await McpTestClient.start(["--access", "write"], home.env);
      try {
        const init = await client.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
        const tools = await client.listTools() as { name: string; description?: string }[];
        const move = tools.find((tool) => tool.name === "board_move")?.description ?? "";
        for (const stage of CANONICAL_STAGES) assert.match(move, new RegExp(`\\b${stage} \\([^)]{10,}\\)`));
        const texts = [(init["result"] as { instructions: string }).instructions, ...tools.map((tool) => tool.description ?? "")];
        for (const text of texts) {
          assert.doesNotMatch(text, /\b(when|before|after|always|must|should)\b[^.]*\b(move|stage|in_progress|in_review|done)\b/i);
          assert.doesNotMatch(text, /\bmove (the|a|your) card to (in_progress|in_review|waiting_human|waiting_release|done)\b/i);
        }
      } finally {
        await client.close();
      }
    });
  });
});
