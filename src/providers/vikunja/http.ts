import { BoardError, getErrorMessage } from "../../domain/errors.js";

/**
 * Minimal Vikunja REST client (FR-03, FR-08, ERR-03, API-02).
 *
 * - Every request has a timeout (15 seconds by default).
 * - Reads retry transient failures up to three attempts in total with backoff.
 * - Writes are sent once. A write retries only when it provably never reached the
 *   server (connection refused). A timeout or dropped connection after sending is
 *   reported as WRITE_UNCERTAIN and is never replayed (AC-75).
 * - The token travels only in the Authorization header and never in errors.
 */

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const MAX_ATTEMPTS = 3;

const TRANSIENT_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface VikunjaHttpOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Backoff base in milliseconds between read attempts (tests shorten it). */
  readonly backoffMs?: number;
}

export interface VikunjaResponse<T> {
  readonly data: T;
  readonly totalPages: number | null;
}

/**
 * Require HTTPS except on loopback, before any credential is sent (FR-03, AC-112).
 * Returns the normalized origin + path prefix without a trailing slash.
 */
export function normalizeVikunjaBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Invalid Vikunja address "${raw}". Expected an absolute https:// URL.`,
    });
  }
  if (url.username !== "" || url.password !== "") {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: "Do not embed credentials in the Vikunja address.",
    });
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new BoardError({
      code: "INVALID_ARGUMENT",
      message: `Refusing to connect to ${url.protocol}//${url.host}: Board requires verified HTTPS for non-loopback Vikunja servers. No credentials were sent.`,
    });
  }
  const pathname = url.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  return `${url.protocol}//${url.host}${pathname}`;
}

function isConnectionRefused(err: unknown): boolean {
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause;
  return cause?.code === "ECONNREFUSED";
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function messageFromBody(body: unknown): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === "string") {
      return message;
    }
  }
  return "";
}

export class VikunjaHttp {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly backoffMs: number;
  private readonly signal: AbortSignal | undefined;

  public constructor(options: VikunjaHttpOptions) {
    this.baseUrl = normalizeVikunjaBaseUrl(options.baseUrl);
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.signal = options.signal;
    this.backoffMs = options.backoffMs ?? 250;
  }

  public async get<T>(path: string): Promise<VikunjaResponse<T>> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.send<T>("GET", path, undefined);
      } catch (err: unknown) {
        lastError = err;
        if (this.signal?.aborted || !this.isTransientReadFailure(err) || attempt === MAX_ATTEMPTS) {
          break;
        }
        await sleep(this.backoffMs * 2 ** (attempt - 1));
      }
    }
    throw this.toBoardError(lastError, "GET", path);
  }

  /** Send a mutation once; see the class comment for the retry rules. */
  public async write<T>(method: "PUT" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return (await this.send<T>(method, path, body)).data;
      } catch (err: unknown) {
        if (isConnectionRefused(err) && attempt < MAX_ATTEMPTS) {
          await sleep(this.backoffMs * 2 ** (attempt - 1));
          continue;
        }
        if (
          isTimeout(err) ||
          (err instanceof TypeError && !isConnectionRefused(err)) ||
          (err instanceof VikunjaStatusError && (err.status === 408 || err.status >= 500))
        ) {
          throw new BoardError({
            code: "WRITE_UNCERTAIN",
            message: `Vikunja did not confirm ${method} ${path}. The change may or may not have been applied; read the card before retrying. Board did not resend it.`,
            cause: err,
          });
        }
        throw this.toBoardError(err, method, path);
      }
    }
  }

  private async send<T>(method: string, path: string, body: unknown): Promise<VikunjaResponse<T>> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${this.token}`,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const deadline = AbortSignal.timeout(this.timeoutMs);
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: this.signal === undefined ? deadline : AbortSignal.any([this.signal, deadline]),
    });
    const text = await res.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      throw new VikunjaStatusError(res.status, messageFromBody(parsed));
    }
    const pagesHeader = res.headers.get("x-pagination-total-pages");
    const totalPages = pagesHeader !== null ? Number.parseInt(pagesHeader, 10) : null;
    return {
      data: parsed as T,
      totalPages: totalPages !== null && Number.isFinite(totalPages) ? totalPages : null,
    };
  }

  private isTransientReadFailure(err: unknown): boolean {
    if (err instanceof VikunjaStatusError) {
      return TRANSIENT_STATUS.has(err.status);
    }
    return isTimeout(err) || err instanceof TypeError;
  }

  private toBoardError(err: unknown, method: string, path: string): BoardError {
    if (err instanceof BoardError) {
      return err;
    }
    if (err instanceof VikunjaStatusError) {
      if (err.status === 401 || err.status === 403) {
        return new BoardError({
          code: "ACCESS_DENIED",
          message: `Vikunja refused ${method} ${path} (HTTP ${err.status}). The token may be invalid or lack this permission.`,
          details: { status: err.status },
          cause: err,
        });
      }
      if (err.status === 404) {
        return new BoardError({
          code: "NOT_FOUND",
          message: `Vikunja resource not found: ${method} ${path}.`,
          details: { status: err.status },
          cause: err,
        });
      }
      return new BoardError({
        code: "PROVIDER_ERROR",
        message: `Vikunja returned HTTP ${err.status} for ${method} ${path}${err.detail.length > 0 ? `: ${err.detail}` : ""}.`,
        details: { status: err.status },
        cause: err,
      });
    }
    return new BoardError({
      code: "PROVIDER_ERROR",
      message: `Vikunja request ${method} ${path} failed: ${getErrorMessage(err)}`,
      cause: err,
    });
  }
}

export class VikunjaStatusError extends Error {
  public readonly status: number;
  public readonly detail: string;

  public constructor(status: number, detail: string) {
    super(`HTTP ${status}${detail.length > 0 ? `: ${detail}` : ""}`);
    this.name = "VikunjaStatusError";
    this.status = status;
    this.detail = detail;
  }
}
