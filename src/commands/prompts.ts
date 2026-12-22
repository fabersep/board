import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { stripVTControlCharacters, styleText } from "node:util";

/**
 * Terminal prompts for guided setup (FR-03, AC-192 to AC-199, AC-214). Node decodes the
 * keys; this module only draws lists. Colors follow NO_COLOR through styleText, and the
 * markers carry the same meaning without color.
 */

/** The message, when set, replaces the generic cancel line. */
export class SetupCancelled extends Error {}

export interface Choice<T> {
  readonly value: T;
  readonly name: string;
  readonly detail?: string;
  /** Shown instead of the detail; the entry cannot be highlighted. */
  readonly unavailable?: string;
  /** Escape selects this entry. */
  readonly back?: boolean;
}

export const BACK: Choice<undefined> = { value: undefined, name: "Back", back: true };

interface Key { readonly name?: string; readonly ctrl?: boolean }

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const graphemes = new Intl.Segmenter();

/** Remove terminal control sequences from text that may come from a server or a file. */
function clean(value: string): string {
  return stripVTControlCharacters(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

function cells(text: string): string[] {
  return Array.from(graphemes.segment(text), ({ segment }) => segment);
}

function width(text: string): number {
  return cells(text).reduce((total, cell) => total + (WIDE.test(cell) ? 2 : 1), 0);
}

/** Wrap at spaces, and inside a word only when it is longer than a line. */
function wrap(text: string, columns: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line !== "" && width(line) + 1 + width(word) <= columns) {
      line += ` ${word}`;
      continue;
    }
    if (line !== "") lines.push(line);
    line = "";
    for (const cell of cells(word)) {
      if (line !== "" && width(line + cell) > columns) {
        lines.push(line);
        line = "";
      }
      line += cell;
    }
  }
  return [...lines, line];
}

export function print(value: string): void {
  process.stdout.write(`${clean(value)}\n`);
}

export function printHeading(value: string): void {
  process.stdout.write(`\n${styleText("bold", clean(value))}\n`);
}

export function printDetail(value: string): void {
  process.stdout.write(`${clean(value).split("\n").map((line) => styleText("gray", line)).join("\n")}\n`);
}

/** One aligned summary line: a bold label, a value and a gray detail. */
export function printRow(label: string, value: string, detail = ""): void {
  const parts = [
    styleText("bold", clean(label).padEnd(18)),
    clean(value),
    detail === "" ? "" : styleText("gray", clean(detail)),
  ];
  process.stdout.write(`${parts.filter((part) => part !== "").join("  ")}\n`);
}

export interface Prompts {
  readonly signal: AbortSignal;
  close(): void;
  ask(label: string, suggestion?: string): Promise<string>;
  /** Like ask, but Escape returns undefined. */
  askOrBack(label: string, options?: { secret?: boolean }): Promise<string | undefined>;
  select<T>(title: string, choices: readonly Choice<T>[], initial?: T): Promise<T>;
  selectMany<T>(title: string, choices: readonly Choice<T>[]): Promise<readonly T[]>;
  /** A checklist that starts from given marks; "mixed" stays until the entry is toggled. */
  checklist<T>(title: string, choices: readonly (Choice<T> & { readonly mark: Mark })[]): Promise<ReadonlyMap<T, Mark>>;
}

/** "mixed": the targets of the list differ for this entry. */
export type Mark = boolean | "mixed";

export function createPrompts(): Prompts {
  const abort = new AbortController();
  let hidden = false;
  const output = Object.defineProperty(new Writable({
    write(chunk: Buffer, _encoding, callback) {
      if (!hidden) process.stdout.write(chunk);
      callback();
    },
  }), "columns", { get: () => process.stdout.columns });
  const input = process.stdin;
  const terminal = createInterface({ input, output, terminal: true, historySize: 0, escapeCodeTimeout: 50 });
  const checkKey = (_character: string, key?: Key): void => {
    if (key?.ctrl && key.name === "d") terminal.close();
  };
  input.prependListener("keypress", checkKey);
  terminal.on("SIGINT", () => terminal.close());
  terminal.once("close", () => {
    input.off("keypress", checkKey);
    abort.abort();
  });
  const clearLine = (): void => {
    terminal.write(null, { ctrl: true, name: "e" });
    terminal.write(null, { ctrl: true, name: "u" });
  };

  async function question(label: string, options: { secret?: boolean; suggestion?: string; back?: boolean }): Promise<string | undefined> {
    if (abort.signal.aborted) throw new SetupCancelled();
    const hint = [options.secret ? "hidden" : "", options.back ? "Esc goes back" : ""].filter(Boolean).join(", ");
    const prompt = `${styleText("bold", clean(label))}${options.suggestion === undefined ? "" : styleText("gray", ` [${clean(options.suggestion)}]`)}${hint === "" ? "" : styleText("gray", ` (${hint})`)}: `;
    const goBack = new AbortController();
    const onKey = (_character: string, key?: Key): void => {
      if (options.back && key?.name === "escape") goBack.abort();
    };
    hidden = options.secret === true;
    if (hidden) process.stdout.write(prompt);
    input.on("keypress", onKey);
    try {
      const answer = await terminal.question(hidden ? "" : prompt, { signal: AbortSignal.any([abort.signal, goBack.signal]) });
      return answer.trim() || options.suggestion || "";
    } catch (error) {
      if (abort.signal.aborted) throw new SetupCancelled();
      if (!goBack.signal.aborted) throw error;
      hidden = true;
      clearLine();
      process.stdout.write("\n");
      return undefined;
    } finally {
      input.off("keypress", onKey);
      if (options.secret && !goBack.signal.aborted) process.stdout.write("\n");
      hidden = false;
    }
  }

  /** Draw a list and handle its keys until Enter, Escape (with a back entry) or cancellation. */
  function choose<T>(title: string, choices: readonly Choice<T>[], start: number, checked?: Map<number, Mark>, toggleAll = false): Promise<number> {
    if (abort.signal.aborted) throw new SetupCancelled();
    const enabled = choices.flatMap((choice, index) => (choice.unavailable === undefined ? [index] : []));
    const texts = choices.map((choice) => ({
      name: clean(choice.name).replace(/\s+/g, " "),
      detail: clean(choice.unavailable === undefined ? choice.detail ?? "" : `unavailable: ${choice.unavailable}`).replace(/\s+/g, " "),
    }));
    const nameWidth = Math.min(28, Math.max(...texts.map(({ name }) => width(name))));
    let cursor = enabled.includes(start) ? start : enabled[0] ?? 0;
    let top = 0;
    let drawn: number[] = [];

    const entry = (index: number, columns: number): { plain: string; styled: string }[] => {
      const text = texts[index];
      const choice = choices[index];
      if (text === undefined || choice === undefined) return [];
      const focused = index === cursor;
      const mark = `${focused ? "❯" : " "} ${checked === undefined ? "" : checked.get(index) === "mixed" ? "[~] " : checked.get(index) ? "[x] " : "[ ] "}`;
      const indent = " ".repeat(mark.length);
      const paint = (value: string): string =>
        choice.unavailable !== undefined ? styleText("gray", value) : focused ? styleText(["cyan", "bold"], value) : styleText("bold", value);
      const gap = " ".repeat(Math.max(0, nameWidth - width(text.name)) + 2);
      const single = `${mark}${text.name}${text.detail === "" ? "" : `${gap}${text.detail}`}`;
      if (width(single) <= columns) {
        return [{ plain: single, styled: paint(mark + text.name) + (text.detail === "" ? "" : gap + styleText("gray", text.detail)) }];
      }
      return [
        ...wrap(text.name, columns - mark.length).map((line, row) => {
          const plain = `${row === 0 ? mark : indent}${line}`;
          return { plain, styled: paint(plain) };
        }),
        ...(text.detail === "" ? [] : wrap(text.detail, columns - indent.length - 2)).map((line) => {
          const plain = `${indent}  ${line}`;
          return { plain, styled: styleText("gray", plain) };
        }),
      ];
    };

    const erase = (): string => {
      // A resize may have re-wrapped the drawn lines, so count rows at the current width.
      const columns = process.stdout.columns || 80;
      const rows = drawn.reduce((total, line) => total + Math.max(1, Math.ceil(line / columns)), 0);
      return rows === 0 ? "" : `\r${rows > 1 ? `\u001b[${rows - 1}A` : ""}\u001b[J`;
    };

    const draw = (): void => {
      const columns = Math.max(20, (process.stdout.columns || 80) - 1);
      const heading = wrap(clean(title), columns).map((line) => ({ plain: line, styled: styleText("bold", line) }));
      const keys = [
        "↑↓ move", ...(checked === undefined ? [] : ["Space toggle"]), ...(toggleAll ? ["A all or none"] : []), `Enter ${checked === undefined ? "select" : "continue"}`,
        ...(choices.some((choice) => choice.back) ? ["Esc back"] : []), "Ctrl-C cancel",
      ].join(" · ");
      const footer = wrap(keys, columns).map((line) => ({ plain: line, styled: styleText("gray", line) }));
      const entries = choices.map((_choice, index) => entry(index, columns));
      // Two rows are kept for the "more" markers and one for the terminal's last line.
      const room = Math.max(1, (process.stdout.rows || 24) - heading.length - footer.length - 3);
      const size = (from: number, to: number): number => entries.slice(from, to).reduce((total, lines) => total + lines.length, 0);
      if (size(0, entries.length) <= room) top = 0;
      top = Math.min(top, cursor);
      while (top < cursor && size(top, cursor + 1) > room) top += 1;
      let end = cursor + 1;
      while (end < entries.length && size(top, end + 1) <= room) end += 1;
      const more = (arrow: string) => ({ plain: `  ${arrow} more`, styled: styleText("gray", `  ${arrow} more`) });
      const lines = [
        ...heading, ...(top > 0 ? [more("↑")] : []), ...entries.slice(top, end).flat(),
        ...(end < entries.length ? [more("↓")] : []), ...footer,
      ];
      const start = erase();
      drawn = lines.map(({ plain }) => width(plain));
      process.stdout.write(start + lines.map(({ styled }) => styled).join("\n"));
    };

    return new Promise<number>((resolve, reject) => {
      const stop = (): void => {
        input.off("keypress", onKey);
        process.stdout.off("resize", draw);
        abort.signal.removeEventListener("abort", onAbort);
        process.stdout.write("\u001b[?25h");
      };
      const finish = (index: number, answer: string): void => {
        process.stdout.write(erase());
        stop();
        process.stdout.write(`${styleText("bold", clean(title))}  ${styleText("cyan", answer)}\n`);
        resolve(index);
      };
      const onAbort = (): void => {
        stop();
        process.stdout.write("\n");
        hidden = false;
        reject(new SetupCancelled());
      };
      const onKey = (_character: string, key?: Key): void => {
        if (key === undefined || key.ctrl) return;
        const position = enabled.indexOf(cursor);
        if (key.name === "up" || key.name === "down") {
          cursor = enabled[(position + (key.name === "up" ? enabled.length - 1 : 1)) % enabled.length] ?? cursor;
        } else if (key.name === "space" && checked !== undefined) {
          checked.set(cursor, checked.get(cursor) !== true);
        } else if (key.name === "a" && toggleAll && checked !== undefined) {
          const all = !enabled.every((index) => checked.get(index) === true);
          for (const index of enabled) checked.set(index, all);
        } else if (key.name === "return" || key.name === "enter") {
          const names = checked === undefined ? [cursor] : choices.flatMap((_choice, index) => (checked.get(index) ? [index] : []));
          finish(cursor, names.map((index) => `${texts[index]?.name}${checked?.get(index) === "mixed" ? " (differs)" : ""}`).join(", ") || "none");
          return;
        } else if (key.name === "escape") {
          const back = choices.findIndex((choice) => choice.back);
          if (back >= 0) finish(back, texts[back]?.name ?? "");
          return;
        } else {
          return;
        }
        draw();
      };
      // Readline still receives the keys, so its echo stays hidden until the list is done.
      hidden = true;
      process.stdout.write("\u001b[?25l\n");
      input.on("keypress", onKey);
      process.stdout.on("resize", draw);
      abort.signal.addEventListener("abort", onAbort, { once: true });
      draw();
    }).then((index) => {
      clearLine();
      hidden = false;
      return index;
    });
  }

  return {
    close: () => terminal.close(),
    signal: abort.signal,
    async ask(label, suggestion) {
      return (await question(label, suggestion === undefined ? {} : { suggestion })) ?? "";
    },
    askOrBack(label, options = {}) {
      return question(label, { ...options, back: true });
    },
    async select<T>(title: string, choices: readonly Choice<T>[], initial?: T): Promise<T> {
      const start = initial === undefined ? 0 : choices.findIndex((choice) => choice.value === initial);
      const choice = choices[await choose(title, choices, start)];
      if (choice === undefined) throw new SetupCancelled();
      return choice.value;
    },
    async selectMany<T>(title: string, choices: readonly Choice<T>[]): Promise<readonly T[]> {
      const checked = new Map<number, Mark>();
      await choose(title, choices, 0, checked);
      return choices.filter((_choice, index) => checked.get(index)).map((choice) => choice.value);
    },
    async checklist<T>(title: string, choices: readonly (Choice<T> & { readonly mark: Mark })[]): Promise<ReadonlyMap<T, Mark>> {
      const checked = new Map(choices.map((choice, index) => [index, choice.mark]));
      await choose(title, choices, 0, checked, true);
      return new Map(choices.map((choice, index) => [choice.value, checked.get(index) ?? false]));
    },
  };
}
