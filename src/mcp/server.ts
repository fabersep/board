import * as readline from "node:readline";
import { resolveTaskConnection } from "../commands/tasks.js";
import { getErrorMessage, isBoardError } from "../domain/errors.js";
import { collectEnvSecrets, redactText } from "../domain/redact.js";
import { callTool, TOOL_DEFINITIONS, type ToolContext } from "./tools.js";

/**
 * Local stdio MCP server (FR-04, OQ-04, AC-15).
 *
 * Newline-delimited JSON-RPC 2.0 on standard input and output. Standard output
 * carries protocol messages only; diagnostics go to standard error. There is no
 * network listener. Tool results reuse the CLI `--json` payloads, and tool errors
 * carry the same code and redacted message as the CLI.
 */

export const MCP_SERVER_NAME = "faber-board";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

export interface McpServerOptions extends ToolContext {
  readonly version: string;
  readonly input?: NodeJS.ReadableStream;
  /** Protocol writer; defaults to standard output. */
  readonly write?: (data: string) => void;
  readonly log?: (line: string) => void;
}

const ERR_PARSE = -32700;
const ERR_INVALID_REQUEST = -32600;
const ERR_METHOD_NOT_FOUND = -32601;
const ERR_INVALID_PARAMS = -32602;

/**
 * Reserve standard output for protocol messages: anything else that writes to it
 * (including console logging) is sent to standard error instead. Returns the
 * protocol writer.
 */
export function reserveStdoutForProtocol(): (data: string) => void {
  const protocolWrite = process.stdout.write.bind(process.stdout);
  const toStderr = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
  process.stdout.write = toStderr;
  console.log = (...args: unknown[]) => console.error(...args);
  console.info = (...args: unknown[]) => console.error(...args);
  console.debug = (...args: unknown[]) => console.error(...args);
  return (data: string) => {
    protocolWrite(data);
  };
}

export async function runMcpServer(options: McpServerOptions): Promise<void> {
  const input = options.input ?? process.stdin;
  const write = options.write ?? ((data: string) => void process.stdout.write(data));
  const log = options.log ?? ((line: string) => process.stderr.write(`[faber-board mcp] ${line}\n`));
  const secrets = collectEnvSecrets(options.pathOptions?.env ?? process.env);
  const startupBinding = options.startupBinding ?? (await resolveTaskConnection(options)).binding;
  const ctx: ToolContext = {
    startupBinding,
    ...(options.profileName !== undefined ? { profileName: options.profileName } : {}),
    ...(options.access !== undefined ? { access: options.access } : {}),
    ...(options.caller !== undefined ? { caller: options.caller } : {}),
    ...(options.pathOptions !== undefined ? { pathOptions: options.pathOptions } : {}),
  };

  // The app half of the agent signature comes from the connecting client.
  let clientName: string | undefined;

  const send = (message: unknown): void => {
    write(`${JSON.stringify(message)}\n`);
  };
  const reply = (id: string | number | null, result: unknown): void => send({ jsonrpc: "2.0", id, result });
  const fail = (id: string | number | null, code: number, message: string): void =>
    send({ jsonrpc: "2.0", id, error: { code, message } });

  const handle = async (request: JsonRpcRequest): Promise<void> => {
    const id = request.id ?? null;
    const isNotification = request.id === undefined;
    switch (request.method) {
      case "initialize": {
        const clientInfo = request.params?.["clientInfo"] as { name?: unknown } | undefined;
        clientName = typeof clientInfo?.name === "string" ? clientInfo.name : undefined;
        const requested = request.params?.["protocolVersion"];
        const protocolVersion =
          typeof requested === "string" && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : LATEST_PROTOCOL_VERSION;
        reply(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: MCP_SERVER_NAME, title: "FaberSEP Board", version: options.version },
          instructions:
            "Personal task board. Board, identity and access are fixed by the startup profile. Use board_show to resume a card by key and board_comment with checkpoint to leave a handoff.",
        });
        return;
      }
      case "ping":
        if (!isNotification) reply(id, {});
        return;
      case "tools/list":
        reply(id, { tools: TOOL_DEFINITIONS });
        return;
      case "tools/call": {
        const name = request.params?.["name"];
        if (typeof name !== "string") {
          fail(id, ERR_INVALID_PARAMS, "tools/call requires a tool name.");
          return;
        }
        try {
          const result = await callTool(name, request.params?.["arguments"], {
            ...ctx,
            ...(clientName !== undefined ? { clientName } : {}),
          });
          const text = JSON.stringify(result, null, 2);
          reply(id, {
            content: [{ type: "text", text }],
            structuredContent: result as Record<string, unknown>,
            isError: false,
          });
        } catch (err: unknown) {
          const code = isBoardError(err) ? err.code : "INTERNAL_ERROR";
          const message = redactText(getErrorMessage(err), secrets);
          if (!isBoardError(err)) log(`unexpected error in ${name}: ${message}`);
          const payload = { ok: false, error: { code, message } };
          reply(id, { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: true });
        }
        return;
      }
      default:
        if (request.method.startsWith("notifications/")) return;
        if (!isNotification) fail(id, ERR_METHOD_NOT_FOUND, `Method not found: ${request.method}`);
    }
  };

  const rl = readline.createInterface({ input, crlfDelay: Infinity, terminal: false });
  const pending = new Set<Promise<void>>();
  log(`ready (stdio, ${TOOL_DEFINITIONS.length} tools)`);

  for await (const line of rl) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let message: unknown;
    try {
      message = JSON.parse(trimmed);
    } catch {
      fail(null, ERR_PARSE, "Parse error");
      continue;
    }
    const batch = Array.isArray(message) ? message : [message];
    for (const item of batch) {
      if (typeof item !== "object" || item === null || (item as JsonRpcRequest).jsonrpc !== "2.0" || typeof (item as JsonRpcRequest).method !== "string") {
        // Responses from the client (none expected) and malformed messages.
        if (typeof item === "object" && item !== null && "method" in item) fail(null, ERR_INVALID_REQUEST, "Invalid request");
        continue;
      }
      const task = handle(item as JsonRpcRequest).catch((err: unknown) => {
        log(`request failed: ${redactText(getErrorMessage(err), secrets)}`);
        const id = (item as JsonRpcRequest).id;
        if (id !== undefined) fail(id ?? null, -32603, "Internal error");
      });
      pending.add(task);
      void task.finally(() => pending.delete(task));
    }
  }
  await Promise.all(pending);
}
