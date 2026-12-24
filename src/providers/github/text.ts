import { SIGNATURE_MARK } from "../../domain/signature.js";
import {
  damagedBlockError,
  EMPTY_METADATA,
  FENCE_CLOSE,
  FENCE_OPEN,
  metadataPayload,
  parseBlockJson,
  readMetadata,
  renderBlock,
  type FallbackMetadata,
} from "../fallback-block.js";

/**
 * Issue descriptions and comments (feature 07, FR-03 and FR-06). GitHub stores Markdown as
 * it was sent, so the text needs no conversion. Its web editor saves Windows line endings.
 */

export interface IssueMetadata extends FallbackMetadata {
  readonly startDate: string | null;
  readonly dueDate: string | null;
}

export const EMPTY_ISSUE_METADATA: IssueMetadata = { ...EMPTY_METADATA, startDate: null, dueDate: null };

export type ParsedBody = { readonly prose: string } & (
  | { readonly status: "none" }
  | { readonly status: "valid"; readonly metadata: IssueMetadata }
  | { readonly status: "damaged"; readonly block: string }
);

export function normalizeText(raw: string | null): string {
  return (raw ?? "").replace(/\r\n?/g, "\n");
}

function readDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined;
}

function readIssueMetadata(json: string): IssueMetadata | null {
  const record = parseBlockJson(json);
  const base = record === null ? null : readMetadata(record);
  if (record === null || base === null) return null;
  const startDate = readDate(record["startDate"]);
  const dueDate = readDate(record["dueDate"]);
  return startDate === undefined || dueDate === undefined ? null : { ...base, startDate, dueDate };
}

/** Split a description into what a person wrote and the trailing faber-board block. */
export function parseBody(raw: string | null): ParsedBody {
  const text = normalizeText(raw);
  const start = text.lastIndexOf(FENCE_OPEN);
  if (start === -1) return { status: "none", prose: text };
  const prose = text.slice(0, start).replace(/\n{1,2}$/, "");
  const block = text.slice(start);
  const trimmed = block.trimEnd();
  const metadata = trimmed.length > FENCE_OPEN.length && trimmed.endsWith(FENCE_CLOSE)
    ? readIssueMetadata(trimmed.slice(FENCE_OPEN.length, -FENCE_CLOSE.length))
    : null;
  return metadata === null ? { status: "damaged", prose, block } : { status: "valid", prose, metadata };
}

function join(prose: string, block: string): string {
  return prose === "" ? block : `${prose}\n\n${block}`;
}

export function renderBody(prose: string, metadata: IssueMetadata): string {
  const payload = {
    ...metadataPayload(metadata),
    ...(metadata.startDate !== null ? { startDate: metadata.startDate } : {}),
    ...(metadata.dueDate !== null ? { dueDate: metadata.dueDate } : {}),
  };
  return Object.keys(payload).length === 0 ? prose : join(prose, renderBlock(payload));
}

/**
 * The next stored description. New prose keeps a damaged block as it is; a change of the
 * fields inside a damaged block is refused.
 */
export function updateBody(
  raw: string | null,
  change: { readonly prose?: string; readonly metadata?: (previous: IssueMetadata) => IssueMetadata },
): string {
  const current = parseBody(raw);
  const prose = change.prose !== undefined ? normalizeText(change.prose) : current.prose;
  if (current.status === "damaged") {
    if (change.metadata !== undefined) throw damagedBlockError("GitHub");
    return join(prose, current.block);
  }
  const previous = current.status === "valid" ? current.metadata : EMPTY_ISSUE_METADATA;
  return renderBody(prose, change.metadata === undefined ? previous : change.metadata(previous));
}

const SIGNED = new RegExp(`^${SIGNATURE_MARK}([^\\n${SIGNATURE_MARK}]+)${SIGNATURE_MARK}\\n*`);

/** The signature is the first line, between invisible marks, so a typed line is never read as one. */
export function signedText(signature: string | undefined, text: string): string {
  return signature === undefined ? text : `${SIGNATURE_MARK}${signature}${SIGNATURE_MARK}\n\n${text}`;
}

export function readSignedText(raw: string | null): { readonly signature: string | null; readonly text: string } {
  const text = normalizeText(raw);
  const match = SIGNED.exec(text);
  return match === null ? { signature: null, text } : { signature: match[1]!, text: text.slice(match[0].length) };
}
