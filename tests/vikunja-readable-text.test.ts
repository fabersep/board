import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { runVikunjaConnectCommand } from "../src/commands/connect-vikunja.js";
import {
  runAddCommand,
  runCheckpointCommand,
  runCommentCommand,
  runEditCommand,
  runLinkCommand,
  runShowCommand,
} from "../src/commands/tasks.js";
import { callTool } from "../src/mcp/tools.js";
import { createDisposableHome, type DisposableHome } from "./helpers/disposable.js";

interface StoredTask {
  id: number;
  title: string;
  description: string;
  priority: number;
  [extra: string]: unknown;
}

interface Board {
  readonly tasks: StoredTask[];
  readonly comments: { id: number; comment: string; author: { id: number; username: string }; created: string }[];
  readonly writes: string[];
  readonly pathOptions: { env: DisposableHome["env"] };
}

const CREATED = "2026-12-01T00:00:00Z";

/** A connected board on an in-process stand-in that stores text exactly as it is sent. */
async function withBoard(description: string, run: (board: Board) => Promise<void>): Promise<void> {
  const task = (id: number, text: string): StoredTask => ({
    id, project_id: 1, title: `Task ${id}`, description: text, priority: 3, done: false, created: CREATED, updated: CREATED,
  });
  const tasks = [task(1, description)];
  const comments: Board["comments"] = [];
  const writes: string[] = [];
  const addComment = (comment: string) => {
    const stored = { id: comments.length + 1, comment, author: { id: 1, username: "owner" }, created: CREATED };
    comments.push(stored);
    return stored;
  };
  const view = { id: 2, title: "Kanban", view_kind: "kanban", done_bucket_id: 11 };
  const project = { id: 1, title: "Work", identifier: "WORK" };
  const columns = () => [{ id: 10, title: "To-Do", count: tasks.length, tasks }, { id: 11, title: "Done", count: 0, tasks: [] }];

  const respond = (method: string, pathname: string, body: Record<string, unknown>): unknown => {
    if (method !== "GET") writes.push(`${method} ${pathname}`);
    if (pathname === "/api/v1/projects/1/tasks") {
      const created = task(tasks.length + 1, String(body["description"]));
      tasks.push({ ...created, title: String(body["title"]) });
      return created;
    }
    const taskMatch = /^\/api\/v1\/tasks\/(\d+)(\/comments)?$/.exec(pathname);
    if (taskMatch !== null) {
      const found = tasks.find((entry) => entry.id === Number(taskMatch[1]));
      if (taskMatch[2] !== undefined) return method === "PUT" ? addComment(String(body["comment"])) : comments;
      if (found !== undefined && method === "POST") Object.assign(found, body);
      return found;
    }
    if (method !== "GET") return {};
    return {
      "/api/v1/user": { id: 1, username: "owner" },
      "/api/v1/projects": [project],
      "/api/v1/projects/1": project,
      "/api/v1/projects/1/views": [view],
      "/api/v1/projects/1/views/2": view,
      "/api/v1/projects/1/views/2/buckets": columns().map(({ id, title }) => ({ id, title })),
      "/api/v1/projects/1/views/2/tasks": columns(),
    }[pathname];
  };

  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => { raw += String(chunk); });
    request.on("end", () => {
      const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
      const json = respond(request.method ?? "", pathname, raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>));
      response.writeHead(json === undefined ? 404 : 200, { "content-type": "application/json" });
      response.end(JSON.stringify(json ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const home = await createDisposableHome();
  try {
    const pathOptions = { env: home.env };
    await runVikunjaConnectCommand({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, readToken: async () => "token",
      project: "1", viewId: 2, profileName: "vikunja", projectKey: "WORK", access: "write",
      mappings: { backlog: "10" }, pathOptions,
    });
    writes.length = 0;
    await run({ tasks, comments, writes, pathOptions });
  } finally {
    await home.cleanup();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const KEY = "WORK-1";
const stored = (board: Board): string => board.tasks[0]?.description ?? "";

const FORMATTED =
  '<h2>Plan</h2><p>Use &lt;b&gt; &amp; &#x27;quotes&#x27;<br>next line</p><p></p>' +
  '<ul><li><p>first</p><ul><li><p>nested</p></li></ul></li><li><p>second</p></li></ul>' +
  '<ol start="3"><li><p>third</p></li></ol>' +
  '<ul data-type="taskList"><li data-checked="true" data-type="taskItem"><label><input type="checkbox" checked="checked"><span></span></label><div><p>done</p></div></li></ul>' +
  '<p>See <a href="https://example.com/doc">the doc</a> and <a href="https://example.com/">https://example.com</a></p>';
const FORMATTED_TEXT = [
  "Plan", "Use <b> & 'quotes'", "next line", "", "- first", "  - nested", "- second", "3. third", "- [x] done",
  "See the doc (https://example.com/doc) and https://example.com",
].join("\n");

const WRITTEN = 'if a < b && c > d:\n    <img src=x onerror=alert(1)>\n\n\ttab  two spaces <script>x</script> &amp;';

describe("Readable card text on Vikunja (FR-02)", () => {
  it("AC-243: formatted description and comment read as plain lines from the CLI and MCP", async () => {
    await withBoard(FORMATTED, async (board) => {
      board.comments.push({ id: 1, comment: FORMATTED, author: { id: 1, username: "owner" }, created: CREATED });
      const { card } = await runShowCommand({ pathOptions: board.pathOptions, cardKey: KEY });
      assert.equal(card.description, FORMATTED_TEXT);
      assert.equal(card.comments[0]?.body, FORMATTED_TEXT);
      const viaMcp = await callTool("board_show", { key: KEY }, { pathOptions: board.pathOptions });
      assert.ok(JSON.stringify(viaMcp).includes(JSON.stringify(FORMATTED_TEXT).slice(1, -1)));
      assert.deepEqual(board.writes, []);
    });
  });

  it("AC-244 / AC-247 / AC-250: older plain text that starts with a tag survives reads and metadata edits", async () => {
    const block = '```faber-board\n{\n  "effort": "low"\n}\n```';
    const older = [
      "<div> is the wrapper.\nSecond line.\nThird.",
      "<p> and <br> are tags; write them as <p></p>",
      "<div> is what we use, see List<T>",
      "<p>One</p> then plain words <br>",
    ];
    for (const prose of older) {
      await withBoard(`${prose}\n\n${block}`, async (board) => {
        const { pathOptions } = board;
        assert.equal((await runShowCommand({ pathOptions, cardKey: KEY })).card.description, prose);
        await runEditCommand({ pathOptions, cardKey: KEY, effortHint: "high" });
        assert.equal(stored(board), `${prose}\n\n${block.replace('"low"', '"high"')}`);
      });
      await withBoard(prose, async (board) => {
        const { card } = await runShowCommand({ pathOptions: board.pathOptions, cardKey: KEY });
        assert.equal(card.description, prose);
      });
    }
  });

  it("AC-244: unformatted text is returned as written", async () => {
    const text = "Wrap it in <p> and keep &amp; as typed.\n\n  indented";
    await withBoard(text, async (board) => {
      assert.equal((await runShowCommand({ pathOptions: board.pathOptions, cardKey: KEY })).card.description, text);
    });
  });

  it("AC-245, AC-246: written text is stored escaped with its line breaks and reads back unchanged", async () => {
    await withBoard("", async (board) => {
      const { pathOptions } = board;
      await runEditCommand({ pathOptions, cardKey: KEY, description: WRITTEN });
      await runCommentCommand({ pathOptions, cardKey: KEY, body: WRITTEN });
      for (const html of [stored(board), board.comments[0]?.comment ?? ""]) {
        assert.deepEqual(html.match(/<[^>]*>/g), ["<p>", "<br>", "<br>", "<br>", "</p>"]);
        assert.ok(html.includes("<br>&nbsp;&nbsp;&nbsp;&nbsp;&lt;img src=x onerror=alert(1)&gt;<br><br>"), html);
        assert.ok(html.includes("tab &nbsp;two spaces"), html);
      }
      const { card } = await runShowCommand({ pathOptions, cardKey: KEY });
      assert.equal(card.description, WRITTEN);
      assert.equal(card.comments[0]?.body, WRITTEN);

      const added = await runAddCommand({ pathOptions, title: "New", description: WRITTEN, effortHint: "low" });
      const shown = await runShowCommand({ pathOptions, cardKey: added.card.key });
      assert.equal(shown.card.description, WRITTEN);
      assert.equal(shown.card.effortHint, "low");
    });
  });

  it("AC-247: title, priority and link changes leave formatted prose as stored", async () => {
    await withBoard(FORMATTED, async (board) => {
      const { pathOptions } = board;
      const renamed = await runEditCommand({ pathOptions, cardKey: KEY, title: "Renamed", priority: 4 });
      assert.equal(stored(board), FORMATTED);
      assert.ok(!(renamed.card.providerWarnings ?? []).some((w) => w.code === "FORMATTING_REPLACED"));
      const same = await runEditCommand({ pathOptions, cardKey: KEY, description: FORMATTED_TEXT });
      assert.equal(stored(board), FORMATTED);
      assert.ok(!(same.card.providerWarnings ?? []).some((w) => w.code === "FORMATTING_REPLACED"));
      await runLinkCommand({ pathOptions, cardKey: KEY, kind: "doc", url: "https://example.com/spec" });
      assert.ok(stored(board).startsWith(`${FORMATTED}<pre><code>\`\`\`faber-board\n`), stored(board));
      const { card } = await runShowCommand({ pathOptions, cardKey: KEY });
      assert.equal(card.description, FORMATTED_TEXT);
      assert.equal(card.links[0]?.url, "https://example.com/spec");
    });
  });

  it("AC-248: replacing a description with an image warns and names it", async () => {
    await withBoard('<p><strong>Look</strong></p><img src="https://example.com/a.png" alt="chart">', async (board) => {
      const { pathOptions } = board;
      const before = await runShowCommand({ pathOptions, cardKey: KEY });
      assert.equal(before.card.description, "Look\n[image: chart] (https://example.com/a.png)");
      const edited = await runEditCommand({ pathOptions, cardKey: KEY, description: "New text" });
      assert.equal(edited.card.description, "New text");
      const warning = edited.warnings.find((w) => w.code === "FORMATTING_REPLACED");
      assert.match(warning?.message ?? "", /bold text, image/);
    });
  });

  const link = { id: "l1", kind: "spec", url: "https://example.com/spec", label: "a  <b>", createdAt: CREATED };
  const json = JSON.stringify({ effort: "low", links: [link] }, null, 2);
  const escaped = json.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const autolinked = JSON.stringify({ effort: "low", links: [{ ...link, label: "" }] })
    .replace(link.url, `<a target="_blank" href="${link.url}">${link.url}</a>`);
  const resaved = {
    "a code block": `<p>Prose</p><pre><code>\`\`\`faber-board\n${escaped}\n\`\`\`</code></pre><p></p>`,
    "one paragraph": `<p>Prose \`\`\`faber-board ${autolinked} \`\`\`</p>`,
    "paragraphs": `<p>Prose</p><p>\`\`\`faber-board</p><p>${autolinked}</p><p>\`\`\`</p>`,
  };

  for (const [shape, description] of Object.entries(resaved)) {
    it(`AC-249: reads a block that Vikunja's editor saved as ${shape} and changes its hint`, async () => {
      await withBoard(description, async (board) => {
        const { pathOptions } = board;
        const { card } = await runShowCommand({ pathOptions, cardKey: KEY });
        assert.equal(card.description, "Prose");
        assert.equal(card.links[0]?.url, link.url);
        const edited = await runEditCommand({ pathOptions, cardKey: KEY, effortHint: "high" });
        assert.equal(edited.card.effortHint, "high");
        assert.equal(edited.card.description, "Prose");
        assert.deepEqual(edited.warnings.filter((w) => w.code === "FALLBACK_METADATA_IGNORED"), []);
        const after = await runShowCommand({ pathOptions, cardKey: KEY });
        assert.equal(after.card.links[0]?.url, link.url);
        assert.ok(stored(board).startsWith("<p>Prose"), stored(board));
      });
    });
  }

  it("AC-250: earlier plain description, block, comment and checkpoint read as before without a write", async () => {
    const block = '```faber-board\n{\n  "effort": "low"\n}\n```';
    for (const prose of ["Line <p>\nsecond  line", "<p>Typed in <em>Vikunja</em></p>"]) {
      await withBoard(`${prose}\n\n${block}`, async (board) => {
        const author = { id: 1, username: "owner" };
        const checkpoint = {
          completed: "a <b>\nc", checks: [{ name: "test", result: "skipped" }], remaining: "none", nextAction: "go", code: { availability: "none" },
        };
        board.comments.push({ id: 1, comment: "old  <p> note\nsecond", author, created: CREATED });
        board.comments.push({ id: 2, comment: `faber-board:checkpoint\n${JSON.stringify(checkpoint)}`, author, created: CREATED });
        const { card } = await runShowCommand({ pathOptions: board.pathOptions, cardKey: KEY });
        assert.equal(card.description, prose.startsWith("<p>Typed") ? "Typed in Vikunja" : prose);
        assert.equal(card.effortHint, "low");
        assert.equal(card.comments[0]?.body, "old  <p> note\nsecond");
        assert.equal(card.handoff.latest?.completed, "a <b>\nc");
        assert.deepEqual(board.writes, []);
      });
    }
  });

  it("AC-245: a new checkpoint is stored escaped and reads back", async () => {
    await withBoard("", async (board) => {
      const { pathOptions } = board;
      const completed = "added <img>  & more\nsecond line";
      await runCheckpointCommand({
        pathOptions, cardKey: KEY,
        draft: { completed, checks: [{ name: "test", result: "skipped" }], remaining: "none", nextAction: "go", code: { availability: "none" } },
      });
      assert.ok(!(board.comments[0]?.comment ?? "").includes("<img>"));
      assert.equal((await runShowCommand({ pathOptions, cardKey: KEY })).card.handoff.latest?.completed, completed);
    });
  });
});
