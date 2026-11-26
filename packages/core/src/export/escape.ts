import { stripAnsi } from "../cluster/signature";

export const ELLIPSIS = "…";
export const MAX_NAME = 200;
export const MAX_MESSAGE = 300;

const INVISIBLE =
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: invisible and combining characters are matched on purpose
  /[\u00AD\u034F\u061C\u115F\u1160\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\u3164\uFE00-\uFE0F\uFEFF\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
/** Line breaks (CR, LF, NEL, LS, PS); turned into spaces before control characters are dropped. */
export const LINE_BREAKS = /[\r\n\u0085\u2028\u2029]+/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are matched on purpose
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Cut to `max` code points, ending in an ellipsis. Never splits a surrogate pair. */
export function truncate(text: string, max: number): string {
  // A code point is at most 2 UTF-16 units, so this slice keeps every code point we may need.
  const head = text.length > max * 2 + 2 ? text.slice(0, max * 2 + 2) : text;
  const points = Array.from(head);
  if (points.length <= max && head === text) return head;
  return `${points.slice(0, max - 1).join("")}${ELLIPSIS}`;
}

/** One line of plain text: no ANSI, no control or invisible characters, whitespace collapsed. */
export function singleLine(text: string, max: number): string {
  // Cap first so a 100k-character value costs little; the cap leaves room for stripped escapes.
  const capped = text.length > max * 8 ? text.slice(0, max * 8) : text;
  const cleaned = stripAnsi(capped)
    .replace(LINE_BREAKS, " ")
    .replace(CONTROL, "")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim();
  return truncate(cleaned, max);
}

/**
 * Report text as an inline code span. Inside a code span GitHub does not render HTML, links,
 * images, @mentions, #123 references or autolinks, so nothing from a report can act on the page.
 * The fence is longer than any backtick run inside. In a table a `|` would end the cell, and
 * `\|` is unreliable next to a backslash, so it becomes U+2223 (looks the same, is not a delimiter).
 */
export function code(text: string, max: number): string {
  const body = singleLine(text, max).replace(/\|/g, "\u2223");
  if (body === "") return "`(empty)`";
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence} ${body} ${fence}`;
}

/**
 * Text we are not sure is ours (a custom title, a date string) as plain Markdown: every
 * punctuation mark that means something is escaped, `<` `>` `&` become entities, and a
 * zero-width space after `@` stops a mention.
 */
export function plain(text: string, max: number): string {
  return singleLine(text, max)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_{}[\]()#+\-.!|~:@$^=]/g, (c) => (c === "@" ? "\\@\u200B" : `\\${c}`));
}
