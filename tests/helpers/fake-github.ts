import * as http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Stand-in for the parts of the GitHub REST API that Board uses. Its behavior follows runs
 * against a real private repository on 2026-12-24: label names ignore case and are created
 * on use, blockers a token cannot read are counted but not listed, and a renamed repository
 * answers with a redirect.
 */

export interface FakeIssue {
  number: number;
  id: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  state_reason: string | null;
  labels: string[];
  assignees: string[];
  blockedBy: FakeIssue[];
  parent: FakeIssue | null;
  comments: { id: number; body: string; user: { login: string }; created_at: string }[];
  isPullRequest: boolean;
  repository: FakeRepository;
  created_at: string;
  updated_at: string;
}

export interface FakeRepository {
  id: number;
  name: string;
  private: boolean;
  visibility: string;
  hasIssues: boolean;
  labels: string[];
  issues: FakeIssue[];
}

export interface FakeToken {
  login: string;
  repositories: string[];
  canWrite: boolean;
}

interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Return a reply to replace GitHub's answer, "drop" to break the connection, or nothing. */
type Intercept = (method: string, path: string, body: Record<string, unknown>) => Reply | "drop" | undefined | void;

const API = "https://api.github.com";
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export class FakeGitHub {
  public readonly repositories: FakeRepository[] = [];
  public readonly tokens = new Map<string, FakeToken>();
  /** Accounts that can be assigned in every repository. */
  public readonly assignable = ["octo", "second"];
  public readonly requests: { method: string; path: string; body: Record<string, unknown> }[] = [];
  /** Runs before a request is handled. */
  public intercept: Intercept = () => undefined;
  /** Runs after a request changed something. */
  public afterWrite: (method: string, path: string) => void = () => undefined;
  public url = "";
  private server: http.Server | null = null;
  private nextId = 1000;
  private clock = Date.parse("2026-12-01T00:00:00Z");

  public async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        const reply = this.handle(req.method ?? "GET", req.url ?? "/", text === "" ? {} : (JSON.parse(text) as Record<string, unknown>), req.headers.authorization ?? "");
        if (reply === "drop") {
          req.socket.destroy();
          return;
        }
        res.writeHead(reply.status, { "content-type": "application/json", ...reply.headers });
        res.end(reply.body === undefined ? "" : JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  public async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server === null ? resolve() : this.server.close(() => resolve())));
  }

  public addRepository(name: string, settings: Partial<FakeRepository> = {}): FakeRepository {
    const repository: FakeRepository = {
      id: this.nextId++, name, private: true, visibility: "private", hasIssues: true, labels: [], issues: [], ...settings,
    };
    this.repositories.push(repository);
    return repository;
  }

  public addIssue(repository: FakeRepository, fields: Partial<FakeIssue> = {}): FakeIssue {
    const now = this.tick();
    const issue: FakeIssue = {
      number: repository.issues.length + 1, id: this.nextId++, title: `Issue ${repository.issues.length + 1}`, body: null, state: "open",
      state_reason: null, labels: [], assignees: [], blockedBy: [], parent: null, comments: [], isPullRequest: false, repository,
      created_at: now, updated_at: now, ...fields,
    };
    repository.issues.push(issue);
    return issue;
  }

  /** Requests whose path matches, as "METHOD path". */
  public matching(pattern: RegExp): string[] {
    return this.requests.map(({ method, path }) => `${method} ${path}`).filter((entry) => pattern.test(entry));
  }

  public writes(): string[] {
    return this.matching(/^(POST|PATCH|DELETE) /);
  }

  /** One second later; GitHub's times have no smaller unit. */
  private tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString().replace(".000Z", "Z");
  }

  private render(issue: FakeIssue): Record<string, unknown> {
    const { blockedBy, parent, comments: _comments, isPullRequest, repository, labels, assignees, ...rest } = issue;
    return {
      ...rest,
      labels: labels.map((name) => ({ name })),
      assignees: assignees.map((login) => ({ login })),
      repository_url: `${API}/repos/${repository.name}`,
      parent_issue_url: parent === null ? null : `${API}/repos/${parent.repository.name}/issues/${parent.number}`,
      issue_dependencies_summary: { total_blocked_by: blockedBy.length },
      ...(isPullRequest ? { pull_request: {} } : {}),
    };
  }

  private handle(method: string, url: string, body: Record<string, unknown>, authorization: string): Reply | "drop" {
    this.requests.push({ method, path: url, body });
    const replaced = this.intercept(method, url, body);
    if (replaced !== undefined) return replaced;
    const reply = this.route(method, new URL(url, API), body, this.tokens.get(authorization.replace("Bearer ", "")));
    if (method !== "GET" && reply.status < 300) this.afterWrite(method, url);
    return reply;
  }

  private route(method: string, url: URL, body: Record<string, unknown>, token: FakeToken | undefined): Reply {
    const missing: Reply = { status: 404, body: { message: "Not Found" } };
    if (token === undefined) return { status: 401, body: { message: "Bad credentials" } };
    if (url.pathname === "/user") return { status: 200, body: { login: token.login } };
    const [, owner = "", name = "", rest = ""] = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(decodeURIComponent(url.pathname)) ?? [];
    const repository = this.repositories.find((entry) => same(entry.name, `${owner}/${name}`));
    if (repository === undefined || !token.repositories.some((entry) => same(entry, repository.name))) return missing;
    if (rest === "") {
      return {
        status: 200,
        body: {
          id: repository.id, name, full_name: repository.name, description: null, private: repository.private,
          visibility: repository.visibility, has_issues: repository.hasIssues, created_at: "2026-12-01T00:00:00Z",
        },
      };
    }
    if (method !== "GET" && !token.canWrite) return { status: 403, body: { message: "Resource not accessible by personal access token" } };
    const page = (entries: readonly unknown[]): Reply => {
      const size = Number(url.searchParams.get("per_page") ?? 30);
      const index = Number(url.searchParams.get("page") ?? 1);
      const next = new URL(url);
      next.searchParams.set("page", String(index + 1));
      return {
        status: 200,
        body: entries.slice((index - 1) * size, index * size),
        headers: entries.length > index * size ? { link: `<${next.href}>; rel="next"` } : {},
      };
    };
    const readable = (issue: FakeIssue): boolean => token.repositories.some((entry) => same(entry, issue.repository.name));
    const byId = (id: unknown): FakeIssue | undefined => this.repositories.flatMap((entry) => entry.issues).find((issue) => issue.id === id);

    if (rest === "/labels") {
      if (method === "GET") return page(repository.labels.map((label) => ({ name: label })));
      const label = String(body["name"]);
      if (repository.labels.some((entry) => same(entry, label))) return { status: 422, body: { message: "Validation Failed" } };
      repository.labels.push(label);
      return { status: 201, body: { name: label } };
    }
    if (rest.startsWith("/assignees/")) {
      return this.assignable.some((login) => same(login, rest.slice("/assignees/".length))) ? { status: 204 } : missing;
    }
    if (rest === "/issues") {
      if (method === "POST") {
        const issue = this.addIssue(repository, { title: String(body["title"]), body: String(body["body"]) });
        this.setLabels(issue, body["labels"] as string[]);
        return { status: 201, body: this.render(issue) };
      }
      const state = url.searchParams.get("state") ?? "open";
      const since = Date.parse(url.searchParams.get("since") ?? "1970-01-01");
      return page(repository.issues
        .filter((issue) => (state === "all" || issue.state === state) && Date.parse(issue.updated_at) >= since)
        .map((issue) => this.render(issue)));
    }
    const [, number = "", list = ""] = /^\/issues\/(\d+)(?:\/(.+))?$/.exec(rest) ?? [];
    const issue = repository.issues.find((entry) => entry.number === Number(number));
    if (issue === undefined) return missing;
    if (method !== "GET") issue.updated_at = this.tick();
    if (list === "") {
      if (method === "PATCH") {
        const { labels, assignees, state_reason: reason, ...plain } = body;
        if (Array.isArray(assignees)) {
          if (!assignees.every((login) => this.assignable.some((entry) => same(entry, String(login))))) return { status: 422, body: { message: "Validation Failed" } };
          issue.assignees = assignees.map((login) => this.assignable.find((entry) => same(entry, String(login)))!);
        }
        if (Array.isArray(labels)) this.setLabels(issue, labels as string[]);
        Object.assign(issue, plain);
        if (body["state"] !== undefined) issue.state_reason = body["state"] === "closed" ? String(reason ?? "completed") : "reopened";
      }
      return { status: 200, body: this.render(issue) };
    }
    if (list === "comments") {
      if (method === "GET") return page(issue.comments);
      const comment = { id: this.nextId++, body: String(body["body"]), user: { login: token.login }, created_at: issue.updated_at };
      issue.comments.push(comment);
      return { status: 201, body: comment };
    }
    if (list === "dependencies/blocked_by") {
      if (method === "GET") return page(issue.blockedBy.filter(readable).map((entry) => this.render(entry)));
      const blocker = byId(body["issue_id"]);
      if (blocker === undefined) return missing;
      issue.blockedBy.push(blocker);
      return { status: 201, body: this.render(issue) };
    }
    if (list.startsWith("dependencies/blocked_by/")) {
      issue.blockedBy = issue.blockedBy.filter((entry) => entry.id !== Number(list.split("/")[2]));
      return { status: 200, body: this.render(issue) };
    }
    if (list === "sub_issues" && method === "GET") {
      return page(this.repositories.flatMap((entry) => entry.issues).filter((entry) => entry.parent === issue && readable(entry)).map((entry) => this.render(entry)));
    }
    const child = byId(body["sub_issue_id"]);
    if (child === undefined) return missing;
    if (list === "sub_issues") {
      if (child.parent !== null && body["replace_parent"] !== true) return { status: 422, body: { message: "Validation Failed" } };
      child.parent = issue;
      return { status: 201, body: this.render(issue) };
    }
    if (list === "sub_issue") {
      child.parent = null;
      return { status: 200, body: this.render(issue) };
    }
    return missing;
  }

  private setLabels(issue: FakeIssue, names: readonly string[]): void {
    const unique = names.filter((name, index) => !names.slice(0, index).some((entry) => same(entry, name)));
    issue.labels = unique.map((name) => {
      const known = issue.repository.labels.find((entry) => same(entry, name));
      if (known === undefined) issue.repository.labels.push(name);
      return known ?? name;
    });
  }
}
