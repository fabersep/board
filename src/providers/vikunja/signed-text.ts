import { SIGNATURE_MARK } from "../../domain/signature.js";
import { textToHtml, toPlainText } from "./rich-text.js";

/**
 * Vikunja has no field for an agent signature, so it is the first line of the
 * comment, between invisible marks: the page shows only the signature, and a line a
 * person typed is never read as one (FR-04, AC-251).
 */

const SIGNED = new RegExp(`^${SIGNATURE_MARK}([^\\n${SIGNATURE_MARK}]+)${SIGNATURE_MARK}\\n*`);

export function signedHtml(signature: string | undefined, text: string): string {
  if (signature === undefined) return textToHtml(text);
  return `${textToHtml(`${SIGNATURE_MARK}${signature}${SIGNATURE_MARK}`)}${textToHtml(text)}`;
}

/** Split a stored comment into its signature, if any, and its plain text. */
export function readSigned(stored: string): { readonly signature: string | null; readonly text: string } {
  const plain = toPlainText(stored);
  const match = SIGNED.exec(plain);
  return match === null ? { signature: null, text: plain } : { signature: match[1]!, text: plain.slice(match[0].length) };
}
