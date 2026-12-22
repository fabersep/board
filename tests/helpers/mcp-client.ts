import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as path from "node:path";

/**
 * Minimal MCP stdio client for tests: starts a fresh `faber-board mcp` process,
 * performs the initialize handshake and records every stdout line so tests can
 * prove that standard output carries JSON-RPC messages only (AC-15).
 */

export const CLI_ENTRY = path.resolve("dist/cli.js");

export interface ToolCallResult {
  readonly isError: boolean;
  readonly structuredContent: Record<string, unknown>;
  readonly content: readonly { type: string; text: string }[];
}

export class McpTestClient {
  public readonly stdoutLines: string[] = [];
  public stderr = "";
  private buffer = "";
  private nextId = 1;
  private readonly waiting = new Map<number, (message: Record<string, unknown>) => void>();
  private readonly exited: Promise<number | null>;

  private constructor(private readonly proc: ChildProcessWithoutNullStreams) {
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 1);
        if (line.length === 0) continue;
        this.stdoutLines.push(line);
        try {
          const message = JSON.parse(line) as Record<string, unknown>;
          const resolve = typeof message["id"] === "number" ? this.waiting.get(message["id"]) : undefined;
          if (resolve !== undefined) {
            this.waiting.delete(message["id"] as number);
            resolve(message);
          }
        } catch {
          // Recorded in stdoutLines; the protocol-purity assertion reports it.
        }
      }
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      this.stderr += chunk;
    });
    this.exited = new Promise((resolve) => proc.once("exit", (code) => resolve(code)));
  }

  public static async start(args: readonly string[], env: NodeJS.ProcessEnv, clientName = "faber-board-tests"): Promise<McpTestClient> {
    const proc = spawn(process.execPath, [CLI_ENTRY, "mcp", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
    const client = new McpTestClient(proc);
    const init = await client.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: clientName, version: "1.0.0" },
    });
    if (init["error"] !== undefined) throw new Error(`initialize failed: ${JSON.stringify(init["error"])}`);
    client.notify("notifications/initialized");
    return client;
  }

  public request(method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    const response = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`MCP request ${method} timed out. stderr: ${this.stderr}`)), 20_000);
      this.waiting.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
    });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) })}\n`);
    return response;
  }

  public notify(method: string, params?: Record<string, unknown>): void {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, ...(params !== undefined ? { params } : {}) })}\n`);
  }

  public sendRaw(line: string): void {
    this.proc.stdin.write(`${line}\n`);
  }

  public async listTools(): Promise<{ name: string; annotations?: Record<string, unknown> }[]> {
    const res = await this.request("tools/list");
    return (res["result"] as { tools: { name: string; annotations?: Record<string, unknown> }[] }).tools;
  }

  public async call(name: string, args: Record<string, unknown> = {}): Promise<ToolCallResult> {
    const res = await this.request("tools/call", { name, arguments: args });
    if (res["error"] !== undefined) throw new Error(`tools/call ${name} failed: ${JSON.stringify(res["error"])}`);
    return res["result"] as ToolCallResult;
  }

  /** Close standard input and wait for a clean exit. */
  public async close(): Promise<number | null> {
    this.proc.stdin.end();
    const timer = setTimeout(() => this.proc.kill("SIGKILL"), 10_000);
    const code = await this.exited;
    clearTimeout(timer);
    return code;
  }
}
