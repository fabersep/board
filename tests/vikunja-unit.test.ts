import * as assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { runInitCommand } from "../src/commands/init.js";
import { runAddCommand } from "../src/commands/tasks.js";
import { runVikunjaConnectCommand } from "../src/commands/connect-vikunja.js";
import { isBoardError } from "../src/domain/errors.js";
import type { BoardProvider } from "../src/providers/contract.js";
import { LocalSqliteProvider } from "../src/providers/sqlite/provider.js";
import { normalizeVikunjaBaseUrl, VikunjaHttp } from "../src/providers/vikunja/http.js";
import { EMPTY_METADATA, parseDescription, updateDescription } from "../src/providers/vikunja/metadata.js";
import { createDisposableHome } from "./helpers/disposable.js";

interface FakeServer {
  readonly url: string;
  readonly requests: { method: string; url: string }[];
  close(): Promise<void>;
}

async function startFakeServer(handler: http.RequestListener): Promise<FakeServer> {
  const requests: { method: string; url: string }[] = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method ?? "", url: req.url ?? "" });
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

describe("Vikunja transport rules (FR-03, FR-08)", () => {
  it("AC-112: refuses plain HTTP to a non-loopback address before any credential is read or sent", async () => {
    assert.throws(() => normalizeVikunjaBaseUrl("http://board.example.com"), /requires verified HTTPS/);
    assert.equal(normalizeVikunjaBaseUrl("http://127.0.0.1:3456/api/v1/"), "http://127.0.0.1:3456");
    assert.equal(normalizeVikunjaBaseUrl("https://board.example.com/"), "https://board.example.com");
    assert.throws(() => normalizeVikunjaBaseUrl("https://user:pw@board.example.com"), /credentials/);

    const home = await createDisposableHome();
    let tokenRead = false;
    try {
      await assert.rejects(
        () =>
          runVikunjaConnectCommand({
            baseUrl: "http://board.example.com",
            project: "1",
            readToken: async () => {
              tokenRead = true;
              return "secret-token";
            },
            pathOptions: { env: home.env },
          }),
        (err: unknown) => isBoardError(err) && err.code === "INVALID_ARGUMENT",
      );
      assert.equal(tokenRead, false, "the token is never even read for an insecure address");
    } finally {
      await home.cleanup();
    }
  });

  it("AC-45: stops a consistently transient read after three attempts", async () => {
    const server = await startFakeServer((_req, res) => {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end('{"message":"busy"}');
    });
    try {
      const client = new VikunjaHttp({ baseUrl: server.url, token: "t", backoffMs: 5 });
      await assert.rejects(() => client.get("/projects/1/views/1/tasks"), (err: unknown) => isBoardError(err) && err.code === "PROVIDER_ERROR");
      assert.equal(server.requests.length, 3);
    } finally {
      await server.close();
    }
  });

  it("does not retry permanent read failures", async () => {
    const server = await startFakeServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    try {
      const client = new VikunjaHttp({ baseUrl: server.url, token: "t", backoffMs: 5 });
      await assert.rejects(() => client.get("/tasks/9"), (err: unknown) => isBoardError(err) && err.code === "NOT_FOUND");
      assert.equal(server.requests.length, 1);
    } finally {
      await server.close();
    }
  });

  it("FR-08: a gateway timeout leaves the write uncertain without replay", async () => {
    const server = await startFakeServer((_req, res) => { res.writeHead(504); res.end(); });
    try {
      const client = new VikunjaHttp({ baseUrl: server.url, token: "t" });
      await assert.rejects(() => client.write("PUT", "/tasks/1/comments", { comment: "hello" }),
        (err: unknown) => isBoardError(err) && err.code === "WRITE_UNCERTAIN");
      assert.equal(server.requests.length, 1);
    } finally {
      await server.close();
    }
  });

  it("AC-75: sends a comment only once when the connection stalls past the timeout", async () => {
    // The server accepts the request and never answers, as if the response was lost.
    const server = await startFakeServer(() => undefined);
    try {
      const client = new VikunjaHttp({ baseUrl: server.url, token: "t", timeoutMs: 200, backoffMs: 5 });
      await assert.rejects(
        () => client.write("PUT", "/tasks/1/comments", { comment: "hello" }),
        (err: unknown) => isBoardError(err) && err.code === "WRITE_UNCERTAIN" && /did not resend/.test(err.message),
      );
      assert.deepEqual(server.requests, [{ method: "PUT", url: "/api/v1/tasks/1/comments" }]);
    } finally {
      await server.close();
    }
  });
});

describe("Fallback metadata block (FR-02)", () => {
  it("AC-05 / AC-07: round-trips hints and keeps prose, links and block when prose changes", () => {
    const stored = updateDescription(
      { status: "none", prose: "" },
      {
        prose: "Human notes with https://example.com/doc",
        metadata: () => ({
          ...EMPTY_METADATA,
          effort: "medium",
          links: [{ id: "l1", kind: "spec", url: "https://example.com/spec", label: "", createdAt: "2026-01-01T00:00:00Z" }],
        }),
      },
    );
    const parsed = parseDescription(stored);
    assert.equal(parsed.status, "valid");
    assert.equal(parsed.prose, "Human notes with https://example.com/doc");
    const edited = parseDescription(updateDescription(parsed, { prose: "Rewritten notes" }));
    assert.ok(edited.status === "valid");
    assert.equal(edited.prose, "Rewritten notes");
    assert.equal(edited.metadata.effort, "medium");
    assert.equal(edited.metadata.links[0]?.url, "https://example.com/spec");
  });

  it("AC-08 / AC-09: reports a damaged block, keeps it verbatim on prose edits and refuses metadata edits", () => {
    const damaged = "Notes\n\n```faber-board\n{\"effort\": \n```";
    const parsed = parseDescription(damaged);
    assert.equal(parsed.status, "malformed");
    assert.equal(updateDescription(parsed, { prose: "New notes" }), "New notes\n\n```faber-board\n{\"effort\": \n```");
    assert.throws(
      () => updateDescription(parsed, { metadata: (prev) => ({ ...prev, effort: "low" }) }),
      (err: unknown) => isBoardError(err) && err.code === "CONFLICT",
    );
    // Access, ownership or stage keys never become fields.
    const sneaky = parseDescription('x\n\n```faber-board\n{"stage":"done","assignee":"root"}\n```');
    assert.ok(sneaky.status === "valid");
    assert.deepEqual(sneaky.metadata, EMPTY_METADATA);
  });
});

describe("Unsupported fields (FR-02)", () => {
  it("AC-103: reports an unsupported field before any write and without contacting the provider", async () => {
    const home = await createDisposableHome();
    try {
      const init = await runInitCommand({ profileName: "dev", access: "write", projectKey: "UNS", pathOptions: { env: home.env } });
      assert.equal(init.preview, false);
      let writes = 0;
      const factory = (): BoardProvider => {
        const real = new LocalSqliteProvider({ databasePath: init.databasePath });
        return Object.assign(Object.create(real) as BoardProvider, {
          getCapabilities: () => ({ ...real.getCapabilities(), labels: "unsupported" as const }),
          addCard: async () => {
            writes += 1;
            throw new Error("must not be called");
          },
          close: () => real.close(),
        });
      };
      await assert.rejects(
        () => runAddCommand({ title: "Labelled", labels: ["x"], providerFactory: factory, pathOptions: { env: home.env } }),
        (err: unknown) => isBoardError(err) && err.code === "UNSUPPORTED_OPERATION" && err.message.includes("labels"),
      );
      assert.equal(writes, 0);
    } finally {
      await home.cleanup();
    }
  });
});
