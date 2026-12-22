import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { runVikunjaConnectCommand } from "../../src/commands/connect-vikunja.js";
import { createDisposableHome, type DisposableHome } from "./disposable.js";

/** In-process stand-in for a Vikunja server, shared by the suites that check stored text. */

export interface StoredTask {
  id: number;
  title: string;
  description: string;
  priority: number;
  [extra: string]: unknown;
}

export interface Board {
  readonly tasks: StoredTask[];
  readonly comments: { id: number; comment: string; author: { id: number; username: string }; created: string }[];
  readonly writes: string[];
  readonly pathOptions: { env: DisposableHome["env"] };
  /** Show every task in the column mapped to In Progress. */
  readonly inProgress: () => void;
}

export const CREATED = "2026-12-01T00:00:00Z";

/** A connected board on an in-process stand-in that stores text exactly as it is sent. */
export async function withBoard(description: string, run: (board: Board) => Promise<void>): Promise<void> {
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
  let doing = false;
  const columns = () => [
    { id: 10, title: "To-Do", count: doing ? 0 : tasks.length, tasks: doing ? [] : tasks },
    { id: 11, title: "Done", count: 0, tasks: [] },
    { id: 12, title: "Doing", count: doing ? tasks.length : 0, tasks: doing ? tasks : [] },
  ];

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
      mappings: { backlog: "10", in_progress: "12" }, pathOptions,
    });
    writes.length = 0;
    await run({ tasks, comments, writes, pathOptions, inProgress: () => { doing = true; } });
  } finally {
    await home.cleanup();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
