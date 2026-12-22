/**
 * Readable card text on Vikunja (FR-02). Vikunja shows descriptions and comments as
 * formatted HTML; Board callers read and write plain text.
 */

/** A start, end or self-closing tag, or a comment. Attribute values may contain ">". */
const TOKEN = /<!--[\s\S]*?-->|<\/?[a-zA-Z][\w:-]*(?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>`]+))?)*\s*\/?>/g;
const ATTRIBUTE = /\s([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+)))?/g;
const BLOCK_START = /^\s*<(?:p|h[1-6]|ul|ol|pre|blockquote|table|hr|img|div)(?=[\s/>])/i;
const VOID_TAGS = new Set(["br", "hr", "img", "input", "col"]);
const LEAF_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre"]);
const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const LOSSY_FORMATTING: Record<string, string> = {
  img: "image", table: "table", strong: "bold text", b: "bold text", em: "italic text", i: "italic text",
  u: "underlined text", s: "struck-through text", del: "struck-through text", mark: "highlighted text",
  h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
  blockquote: "quote", code: "code formatting", pre: "code formatting", hr: "divider", input: "checklist",
  "mention-user": "mention",
};

interface Tag {
  readonly name: string;
  readonly closing: boolean;
  readonly attributes: ReadonlyMap<string, string>;
}

/**
 * True for text that Vikunja's editor or Board stored as HTML: whole blocks with every tag
 * closed in order. Anything else is plain text, even when it starts with a tag.
 */
export function isFormatted(stored: string): boolean {
  if (!BLOCK_START.test(stored)) return false;
  const open: string[] = [];
  let last = 0;
  for (const match of stored.matchAll(TOKEN)) {
    if (open.length === 0 && stored.slice(last, match.index).trim() !== "") return false;
    last = match.index + match[0].length;
    const tag = readTag(match[0]);
    if (tag === null || VOID_TAGS.has(tag.name) || match[0].endsWith("/>")) continue;
    if (!tag.closing) open.push(tag.name);
    else if (open.pop() !== tag.name) return false;
  }
  return open.length === 0 && stored.slice(last).trim() === "";
}

function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (!body.startsWith("#")) return NAMED_ENTITIES[body] ?? entity;
    const code = /^#[xX]/.test(body) ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

function readTag(token: string): Tag | null {
  if (token.startsWith("<!--")) return null;
  const closing = token.startsWith("</");
  const name = /^<\/?([\w:-]+)/.exec(token)?.[1]?.toLowerCase() ?? "";
  const attributes = new Map<string, string>();
  for (const match of token.slice(name.length + 1).matchAll(ATTRIBUTE)) {
    attributes.set((match[1] ?? "").toLowerCase(), decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  return { name, closing, attributes };
}

function comparableAddress(value: string): string {
  return value.trim().replace(/^mailto:/i, "").replace(/\/+$/, "");
}

/** Visible text of stored HTML: blocks become lines, lists keep markers, links keep addresses. */
export function htmlToText(html: string): string {
  let out = "";
  let started = false;
  let open = false;
  let markerPending = false;
  let preDepth = 0;
  let skipDepth = 0;
  let cell = 0;
  /** Collapsible space at the end of the current line, dropped if the line ends there. */
  let trailingSpace = false;
  const lists: { ordered: boolean; next: number }[] = [];
  const links: { start: number; href: string }[] = [];

  const endLine = (): void => {
    if (trailingSpace) out = out.slice(0, -1);
    trailingSpace = false;
  };
  const startLine = (): void => {
    if (markerPending) {
      markerPending = false;
    } else {
      endLine();
      if (started) out += "\n";
    }
    started = true;
    open = true;
  };
  const addText = (raw: string): void => {
    if (skipDepth > 0 || raw.length === 0) return;
    if (preDepth > 0) {
      out += decodeEntities(raw);
      return;
    }
    let chunk = raw.replace(/[ \t\r\n\f]+/g, " ");
    if (!open) {
      if (chunk === " ") return;
      startLine();
      chunk = chunk.replace(/^ /, "");
    } else if (chunk.startsWith(" ") && (out.length === 0 || out.endsWith("\n") || markerPending || trailingSpace)) {
      chunk = chunk.slice(1);
    }
    if (chunk.length === 0) return;
    out += decodeEntities(chunk);
    trailingSpace = chunk.endsWith(" ");
  };
  const addTag = ({ name, closing, attributes }: Tag): void => {
    if (name === "script" || name === "style" || name === "label") {
      skipDepth = Math.max(0, skipDepth + (closing ? -1 : 1));
    } else if (skipDepth > 0) {
      return;
    } else if (LEAF_TAGS.has(name)) {
      if (!closing) startLine();
      else {
        endLine();
        open = false;
      }
      if (name === "pre") preDepth = Math.max(0, preDepth + (closing ? -1 : 1));
    } else if (name === "br") {
      if (!open) startLine();
      endLine();
      out += "\n";
    } else if (name === "hr") {
      startLine();
      out += "---";
      open = false;
    } else if (name === "ul" || name === "ol") {
      if (closing) lists.pop();
      else lists.push({ ordered: name === "ol", next: Number(attributes.get("start") ?? 1) || 1 });
      open = false;
    } else if (name === "li") {
      endLine();
      open = false;
      markerPending = false;
      if (closing) return;
      startLine();
      const list = lists[lists.length - 1];
      const checked = attributes.get("data-checked");
      const marker = list?.ordered === true ? `${list.next++}. ` : "- ";
      const box = checked === undefined ? "" : checked === "true" ? "[x] " : "[ ] ";
      out += `${"  ".repeat(Math.max(0, lists.length - 1))}${marker}${box}`;
      markerPending = true;
    } else if (name === "tr") {
      endLine();
      open = false;
      markerPending = false;
      if (!closing) {
        startLine();
        markerPending = true;
        cell = 0;
      }
    } else if ((name === "td" || name === "th") && !closing) {
      endLine();
      if (cell++ > 0) out += " | ";
      markerPending = true;
      open = true;
    } else if (name === "a") {
      if (!closing) {
        if (!open) startLine();
        links.push({ start: out.length, href: attributes.get("href") ?? "" });
        return;
      }
      const link = links.pop();
      // An address inside the metadata block must not change the block's JSON.
      if (link === undefined || link.href === "" || out.includes("```faber-board")) return;
      if (comparableAddress(out.slice(link.start)) !== comparableAddress(link.href)) {
        out += ` (${link.href})`;
        trailingSpace = false;
      }
    } else if (name === "img" || name === "mention-user") {
      if (closing) return;
      if (!open) startLine();
      const alt = attributes.get("alt") ?? "";
      const source = attributes.get("src") ?? "";
      const label = attributes.get("data-label") ?? attributes.get("data-id") ?? "";
      out += name === "mention-user"
        ? `@${label}`
        : `[image${alt === "" ? "" : `: ${alt}`}]${source === "" || source.startsWith("data:") ? "" : ` (${source})`}`;
      trailingSpace = false;
    }
  };

  let last = 0;
  for (const match of html.matchAll(TOKEN)) {
    addText(html.slice(last, match.index));
    last = match.index + match[0].length;
    const tag = readTag(match[0]);
    if (tag !== null) addTag(tag);
  }
  addText(html.slice(last));
  endLine();
  return out.replace(/\n+$/, "");
}

/** Text as a Board caller reads it; unformatted text is returned unchanged. */
export function toPlainText(stored: string): string {
  return isFormatted(stored) ? htmlToText(stored) : stored;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** HTML that Vikunja shows with the same characters and line breaks, never as formatting. */
export function textToHtml(text: string): string {
  if (text.length === 0) return "";
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) =>
    escapeHtml(line)
      // HTML collapses these spaces unless they are written as non-breaking ones.
      .replace(/ /g, (space, at: number, whole: string) =>
        at === 0 || at === whole.length - 1 || whole[at - 1] === " " ? "&nbsp;" : space)
      .replace(/\t/g, "&#9;"),
  );
  return `<p>${lines.join("<br>")}</p>`;
}

/**
 * Split formatted text at an index into two well-formed halves: tags still open there
 * are closed in the head and reopened in the tail.
 */
export function splitFormatted(html: string, index: number): { head: string; tail: string } {
  const before = html.slice(0, index);
  const stack: { name: string; token: string; end: number }[] = [];
  for (const match of before.matchAll(TOKEN)) {
    const tag = readTag(match[0]);
    if (tag === null || VOID_TAGS.has(tag.name) || match[0].endsWith("/>")) continue;
    if (!tag.closing) stack.push({ name: tag.name, token: match[0], end: match.index + match[0].length });
    else if (stack.some((entry) => entry.name === tag.name)) {
      while (stack.pop()?.name !== tag.name);
    }
  }
  const tail = `${stack.map((entry) => entry.token).join("")}${html.slice(index)}`;
  let head = before.replace(/(?:\s|<br\s*\/?>)+$/i, "");
  // A tag opened only to hold what follows stays out of the head.
  for (let top = stack[stack.length - 1]; top !== undefined && top.end === head.length; top = stack[stack.length - 1]) {
    head = head.slice(0, head.length - top.token.length).replace(/(?:\s|<br\s*\/?>)+$/i, "");
    stack.pop();
  }
  return { head: `${head}${stack.reverse().map((entry) => `</${entry.name}>`).join("")}`, tail };
}

/** Names of the formatting that plain text cannot keep. */
export function lostFormatting(stored: string): readonly string[] {
  if (!isFormatted(stored)) return [];
  const names = new Set<string>();
  for (const match of stored.matchAll(TOKEN)) {
    const tag = readTag(match[0]);
    const lost = tag === null ? undefined : LOSSY_FORMATTING[tag.name];
    if (lost !== undefined) names.add(lost);
  }
  return [...names];
}
