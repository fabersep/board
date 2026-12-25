import { BoardError, getErrorMessage } from "../../domain/errors.js";

/**
 * Minimal client for the github.com REST API (feature 07).
 *
 * - The token goes only to GITHUB_API. Redirects are never followed: GitHub answers a
 *   renamed repository with one.
 * - Every request has a deadline. Reads retry transient failures, up to three attempts.
 * - A write is sent once. Without a clear answer it is reported as uncertain.
 * - A used-up request limit is its own failure, never retried here.
 */

export const GITHUB_API = "https://api.github.com";
const API_VERSION = "2026-03-10";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const TRANSIENT_STATUS = new Set([408, 500, 502, 503, 504]);

export interface GitHubHttpOptions {
  readonly token: string;
  readonly timeoutMs?: number;
  readonly backoffMs?: number;
  /** Cancels running requests, for example when the user leaves the setup guide. */
  readonly signal?: AbortSignal;
}

export interface GitHubPage<T> {
  readonly data: T;
  /** Path of the next page, or null on the last one. */
  readonly next: string | null;
}

class StatusError extends Error {
  public constructor(
    public readonly status: number,
    public readonly detail: string,
    /** Set when the request limit is used up; the time is null when GitHub gave none. */
    public readonly limit: { readonly resetsAt: Date | null } | null,
  ) {
    super(`HTTP ${status}${detail.length > 0 ? `: ${detail}` : ""}`);
    this.name = "StatusError";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** GitHub reports a used-up limit as 403 or 429, told apart from a missing permission by its headers or text. */
function readLimit(res: Response, detail: string): StatusError["limit"] {
  if (res.status !== 403 && res.status !== 429) return null;
  const retryAfter = Number(res.headers.get("retry-after") ?? Number.NaN);
  if (Number.isFinite(retryAfter)) return { resetsAt: new Date(Date.now() + retryAfter * 1000) };
  const reset = Number(res.headers.get("x-ratelimit-reset") ?? Number.NaN);
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    return { resetsAt: Number.isFinite(reset) ? new Date(reset * 1000) : null };
  }
  return res.status === 429 || /rate limit/i.test(detail) ? { resetsAt: null } : null;
}

function readDetail(body: unknown): string {
  if (typeof body !== "object" || body === null) return "";
  const { message, errors } = body as { message?: unknown; errors?: unknown };
  const first: unknown = Array.isArray(errors) ? errors[0] : undefined;
  const reason = typeof first === "object" && first !== null ? (first as { message?: unknown }).message : first;
  return [message, reason].filter((part): part is string => typeof part === "string").join(": ");
}

/** Path of the `next` link; a link to any other server is ignored by failing. */
function nextPath(link: string | null): string | null {
  const url = /<([^>]+)>;\s*rel="next"/.exec(link ?? "")?.[1];
  if (url === undefined) return null;
  if (!url.startsWith(`${GITHUB_API}/`)) {
    throw new BoardError({ code: "PROVIDER_ERROR", message: "GitHub returned a next page on an unexpected address." });
  }
  return url.slice(GITHUB_API.length);
}

function isRefused(err: unknown): boolean {
  return (err as { cause?: { code?: unknown } } | null)?.cause?.code === "ECONNREFUSED";
}

export class GitHubHttp {
  private readonly options: GitHubHttpOptions;

  public constructor(options: GitHubHttpOptions) {
    this.options = options;
  }

  public async get<T>(path: string): Promise<T> {
    return (await this.page<T>(path)).data;
  }

  public async page<T>(path: string): Promise<GitHubPage<T>> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.send<T>("GET", path, undefined);
      } catch (err: unknown) {
        const transient = err instanceof StatusError ? TRANSIENT_STATUS.has(err.status) : !(err instanceof BoardError);
        if (this.options.signal?.aborted === true || !transient || attempt === MAX_ATTEMPTS) throw this.toBoardError(err, "GET", path);
        await this.backoff(attempt);
      }
    }
  }

  /** Every entry of a paged list. More than `maxPages` pages fail instead of being cut off. */
  public async all<T>(path: string, maxPages: number): Promise<T[]> {
    const entries: T[] = [];
    let next: string | null = path;
    for (let page = 1; next !== null; page += 1) {
      if (page > maxPages) {
        throw new BoardError({
          code: "PROVIDER_ERROR",
          message: `The list is longer than the ${maxPages} pages Board reads from GitHub, so it would be incomplete.`,
        });
      }
      const result: GitHubPage<T[]> = await this.page<T[]>(next);
      entries.push(...result.data);
      next = result.next;
    }
    return entries;
  }

  /** Send a change once; only a refused connection, which never reached GitHub, is tried again. */
  public async write<T>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return (await this.send<T>(method, path, body)).data;
      } catch (err: unknown) {
        if (isRefused(err) && attempt < MAX_ATTEMPTS) {
          await this.backoff(attempt);
          continue;
        }
        const answered = err instanceof BoardError || (err instanceof StatusError && err.status !== 408 && err.status < 500);
        if (answered || isRefused(err)) throw this.toBoardError(err, method, path);
        throw new BoardError({
          code: "WRITE_UNCERTAIN",
          message: "GitHub did not confirm the change. It may or may not have been applied; read the card before retrying. Board did not resend it.",
          cause: err,
        });
      }
    }
  }

  private backoff(attempt: number): Promise<void> {
    return sleep((this.options.backoffMs ?? 250) * 2 ** (attempt - 1));
  }

  private async send<T>(method: string, path: string, body: unknown): Promise<GitHubPage<T>> {
    const deadline = AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const res = await fetch(`${GITHUB_API}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.options.token}`,
        "User-Agent": "faber-board",
        "X-GitHub-Api-Version": API_VERSION,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: "manual",
      signal: this.options.signal === undefined ? deadline : AbortSignal.any([this.options.signal, deadline]),
    });
    const text = await res.text();
    if (res.status >= 300 && res.status < 400) {
      throw new BoardError({
        code: "CONFLICT",
        message: "The connected GitHub repository or card was renamed or moved. Board does not follow it. Run faber-board init and update the connection.",
      });
    }
    let parsed: unknown = null;
    try {
      parsed = text.length > 0 ? JSON.parse(text) : null;
    } catch (err: unknown) {
      // Only a success needs its body; a failure is described by its status.
      if (res.ok) throw err;
    }
    if (!res.ok) {
      const detail = readDetail(parsed);
      throw new StatusError(res.status, detail, readLimit(res, detail));
    }
    return { data: parsed as T, next: nextPath(res.headers.get("link")) };
  }

  private toBoardError(err: unknown, method: string, path: string): BoardError {
    if (err instanceof BoardError) return err;
    if (!(err instanceof StatusError)) {
      return new BoardError({ code: "PROVIDER_ERROR", message: `The request to GitHub failed: ${getErrorMessage(err)}`, cause: err });
    }
    const details = { status: err.status };
    if (err.limit !== null) {
      const when = err.limit.resetsAt === null ? "Try again later." : `Try again after ${err.limit.resetsAt.toISOString()}.`;
      const effect = method === "GET" ? "" : " The change was not applied.";
      return new BoardError({ code: "PROVIDER_ERROR", message: `GitHub's request limit is reached.${effect} ${when}`, details, cause: err });
    }
    if (err.status === 401) {
      return new BoardError({
        code: "ACCESS_DENIED",
        message: "GitHub rejected the token. It may have expired or been revoked. Run faber-board init to replace it.",
        details,
        cause: err,
      });
    }
    if (err.status === 403) {
      return new BoardError({
        code: "ACCESS_DENIED",
        message: method === "GET"
          ? "The GitHub token may not read this. It needs the Issues permission for this repository."
          : 'GitHub refused the change, so nothing was applied. The token needs the Issues permission "Read and write" for this repository.',
        details,
        cause: err,
      });
    }
    if (err.status === 404 || err.status === 410) {
      return new BoardError({ code: "NOT_FOUND", message: `GitHub has nothing at ${path.split("?")[0]}, or the token may not see it.`, details, cause: err });
    }
    return new BoardError({
      code: "PROVIDER_ERROR",
      message: `GitHub returned HTTP ${err.status}${err.detail.length > 0 ? `: ${err.detail}` : ""}.${method === "GET" ? "" : " The change was not applied."}`,
      details,
      cause: err,
    });
  }
}
