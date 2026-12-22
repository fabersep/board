import { assertNoReservedMarkers } from "./checkpoint.js";
import { BoardError } from "./errors.js";

/**
 * Agent signature (FR-04, OQ-27 to OQ-29): who wrote a text, as app and model.
 * It is stated by the client, never verified, and gives no access or ownership.
 */

export const MAX_SIGNATURE_LENGTH = 80;
/** Long client names are cut so that the model still fits. */
const MAX_APP_LENGTH = 40;

/** Invisible mark that providers without a signature field put around it. */
export const SIGNATURE_MARK = "\u2063";

/** Names that clients give when they connect over MCP. */
const APP_NAMES: ReadonlyMap<string, string> = new Map([
  ["claude-code", "Claude Code"],
  ["codex-mcp-client", "Codex"],
  ["antigravity-client", "Antigravity"],
]);

function invalid(message: string): BoardError {
  return new BoardError({ code: "INVALID_ARGUMENT", message });
}

/** One nonblank line of at most 80 characters. */
export function validateSignature(raw: string, fieldName = "agent signature"): string {
  const value = raw.trim();
  if (value.length === 0) {
    throw invalid(`The ${fieldName} must not be blank.`);
  }
  if (/[\p{Cc}\u2028\u2029\u2063]/u.test(value)) {
    throw invalid(`The ${fieldName} must be a single line without control characters.`);
  }
  if (value.length > MAX_SIGNATURE_LENGTH) {
    throw invalid(`The ${fieldName} must be at most ${MAX_SIGNATURE_LENGTH} characters.`);
  }
  assertNoReservedMarkers(value, fieldName);
  return value;
}

function appName(clientName: string | undefined): string {
  const name = (clientName ?? "").replace(/[\p{Cc}\s\u2063]+/gu, " ").trim();
  if (name.length === 0) return "MCP client";
  return APP_NAMES.get(name.toLowerCase()) ?? name.slice(0, MAX_APP_LENGTH).trimEnd();
}

/** Signature of an MCP caller: the app from the connection and the model it states. */
export function mcpSignature(clientName: string | undefined, model: string): string {
  if (model.trim().length === 0) {
    throw invalid('Argument "agentModel" must not be blank.');
  }
  return validateSignature(`${appName(clientName)} · ${model.trim()}`, 'signature built from "agentModel"');
}
