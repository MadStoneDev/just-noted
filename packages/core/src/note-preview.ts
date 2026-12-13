// The one plain-text excerpt of a note, shown under its title in the web's
// note list and the app's side panel. Nothing of the markup may show: no
// markdown syntax, no backslash escapes, no HTML tags or entities, no
// empty-line markers.
//
// Search, the "same content?" check and version history keep using
// stripContentToText (html-utils.ts): their rules are tuned for matching and
// comparing, and changing them would change what counts as an edit.

import type { ContentFormat } from "./combined-notes";
import { stripEmptyLineMarkers } from "./empty-line-marker";
import { decodeHtmlEntities, stripHtmlToText } from "./html-utils";

const HTML_TAG = /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/i;

// A backslash escape (CommonMark: any ASCII punctuation). The escaped
// character is swapped for a private-use stand-in so no later step reads it
// as syntax, and swapped back at the end.
const ESCAPE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;
const STAND_IN_BASE = 0xe100;
const STAND_IN = /[-]/g;

const FENCE = /^(`{3,}|~{3,})/;

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}
function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

/** Inline markdown outside code spans → text. */
function inlineProse(s: string): string {
  let t = s.replace(ESCAPE, (_, ch: string) => String.fromCharCode(STAND_IN_BASE + ch.charCodeAt(0)));
  t = t
    .replace(/<((?:https?|mailto):[^>\s]+)>/gi, "$1") // autolinks
    .replace(/<!--[\s\S]*?-->/g, "") // HTML comments
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/gi, "") // inline HTML tags
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, "$1") // images: their alt text
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, "$1") // links: their text
    .replace(/\[\^[^\]]+\]/g, "") // footnote references
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1") // reference links
    .replace(/~~/g, "") // strikethrough
    .replace(/==(?=\S)([^=]*?\S)==/g, "$1"); // highlight
  // Emphasis. A run of * is markup unless it stands alone between spaces
  // ("2 * 3"). A run of _ is markup unless it's inside a word (snake_case).
  t = t.replace(/\*+/g, (run, i: number, str: string) => (isSpace(str[i - 1]) && isSpace(str[i + run.length]) ? run : ""));
  t = t.replace(/_+/g, (run, i: number, str: string) =>
    isWordChar(str[i - 1]) && isWordChar(str[i + run.length]) ? run : "",
  );
  t = decodeHtmlEntities(t);
  return t.replace(STAND_IN, (c) => String.fromCharCode(c.charCodeAt(0) - STAND_IN_BASE));
}

/** One line of prose: code spans kept as written, the rest stripped. */
function inline(line: string): string {
  let out = "";
  let last = 0;
  const code = /(`+)([\s\S]*?[^`])\1(?!`)/g;
  for (let m = code.exec(line); m; m = code.exec(line)) {
    // An escaped backtick doesn't open a code span.
    if (m.index > 0 && line[m.index - 1] === "\\") continue;
    out += inlineProse(line.slice(last, m.index)) + m[2].trim();
    last = m.index + m[0].length;
  }
  return out + inlineProse(line.slice(last));
}

/** Block syntax at the start of a line: quotes, list markers, task boxes, headings. */
function stripBlockPrefix(line: string): string | null {
  let t = line.trim();
  for (let i = 0; i < 4; i++) {
    const before = t;
    t = t
      .replace(/^(?:>\s?)+/, "")
      .replace(/^(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/, "")
      .replace(/^\[[ xX]\](?:\s+|$)/, "")
      .trimStart();
    if (t === before) break;
  }
  if (/^#{1,6}(?:\s|$)/.test(t)) t = t.replace(/^#{1,6}\s*/, "").replace(/\s+#+\s*$/, "");
  if (/^(?:[-*_][ \t]*){3,}$/.test(t) || /^=+$/.test(t)) return null; // rules, setext underlines
  if (/^\[[^\]^][^\]]*\]:\s*\S/.test(t)) return null; // link reference definitions
  if (t.includes("-") && /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/.test(t)) return null; // table alignment rows
  if (t.startsWith("|")) t = t.replace(/(?<!\\)\|/g, " "); // table cells
  return t.replace(/(?<!\\)\\$/, ""); // a hard break: a backslash at the end of the line
}

/** Markdown → plain text, one line per source line; code blocks keep their text. */
export function markdownToPlainText(markdown: string): string {
  const lines = stripEmptyLineMarkers(markdown.replace(/\r\n?/g, "\n")).split("\n");
  const out: string[] = [];
  let fence: string | null = null;
  for (const raw of lines) {
    const bare = raw.trim().replace(/^(?:>\s?)+/, "").trimStart();
    const f = FENCE.exec(bare);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && bare.slice(f[1].length).trim() === "") fence = null;
      else out.push(raw.trim());
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const prose = stripBlockPrefix(raw);
    if (prose === null) continue;
    out.push(inline(prose));
  }
  return out.join("\n");
}

/** A block of the excerpt: a paragraph, heading, list item, table row or code block. */
interface PreviewBlock {
  text: string;
  heading: boolean;
}

const LIST_ITEM = /^(?:[-*+]|\d{1,9}[.)])(?:\s+|$)/;
const ATX_HEADING = /^#{1,6}(?:\s|$)/;

/**
 * Markdown → the excerpt's blocks. A paragraph's lines (soft wraps, hard
 * breaks) stay one block; every heading, list item, table row, quote and code
 * block is a block of its own, so they don't run into each other.
 */
function markdownBlocks(markdown: string): PreviewBlock[] {
  // An empty-line marker is a gap between paragraphs: it ends a block.
  const lines = stripEmptyLineMarkers(markdown.replace(/\r\n?/g, "\n"), { keepLines: true }).split("\n");
  const blocks: PreviewBlock[] = [];
  let cur: { parts: string[]; heading: boolean; quote: boolean; lines: number } | null = null;
  const flush = () => {
    if (cur) {
      const text = cur.parts.join(" ").replace(/[\s\u00a0]+/g, " ").trim();
      if (text) blocks.push({ text, heading: cur.heading });
    }
    cur = null;
  };
  let fence: string | null = null;
  for (const raw of lines) {
    const quoted = /^\s*>/.test(raw);
    const bare = raw.trim().replace(/^(?:>\s?)+/, "").trimStart();
    const f = FENCE.exec(bare);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && bare.slice(f[1].length).trim() === "") {
        fence = null;
        flush();
      } else cur!.parts.push(raw.trim());
      continue;
    }
    if (f) {
      flush();
      fence = f[1];
      cur = { parts: [], heading: false, quote: quoted, lines: 0 };
      continue;
    }
    if (bare === "") {
      flush();
      continue;
    }
    const prose = stripBlockPrefix(raw);
    if (prose === null) {
      // A setext underline makes the single line above it a heading.
      const c = cur as { heading: boolean; lines: number } | null;
      if (c && c.lines === 1 && /^(?:=+|-+)$/.test(bare)) c.heading = true;
      flush();
      continue;
    }
    const heading = ATX_HEADING.test(bare);
    const startsBlock = heading || LIST_ITEM.test(bare) || bare.startsWith("|") || !cur || cur.heading || cur.quote !== quoted;
    if (startsBlock) flush();
    if (!cur) cur = { parts: [], heading, quote: quoted, lines: 0 };
    cur.parts.push(inline(prose));
    cur.lines++;
    if (heading) flush();
  }
  flush();
  return blocks;
}

/** HTML → the excerpt's blocks, split at block-level elements. */
function htmlBlocks(html: string): PreviewBlock[] {
  const BLOCK = "p|div|li|ul|ol|blockquote|pre|tr|table|h[1-6]|hr"; // <br> stays inside its paragraph
  const marked = html
    .replace(/<h[1-6](?:\s[^>]*)?>/gi, "\u0001\u0002")
    .replace(new RegExp(`</?(?:${BLOCK})(?:\\s[^>]*)?/?>`, "gi"), "\u0001");
  return marked
    .split("\u0001")
    .map((chunk) => ({ heading: chunk.startsWith("\u0002"), text: stripHtmlToText(chunk.replace("\u0002", "")) }))
    .filter((b) => b.text !== "");
}

const sameTitle = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim().toLocaleLowerCase() === b.replace(/\s+/g, " ").trim().toLocaleLowerCase();

/**
 * A note's excerpt: plain text on one line, its blocks separated by " · ", at
 * most `maxLength` characters (then "…"). A first heading that repeats the
 * note's `title` is left out (the title shows above it). `format` is the
 * note's stored format; HTML is only treated as HTML when it has tags, and
 * without a format the content decides.
 */
export function notePreview(
  content: string | null | undefined,
  { format, maxLength = 200, title }: { format?: ContentFormat; maxLength?: number; title?: string | null } = {},
): string {
  if (!content) return "";
  const asHtml = format === "markdown" ? false : HTML_TAG.test(content);
  const blocks = asHtml ? htmlBlocks(content) : markdownBlocks(content);
  if (title && blocks[0]?.heading && sameTitle(blocks[0].text, title)) blocks.shift();
  const text = blocks.map((b) => b.text).join(" · ");
  if (text.length <= maxLength) return text;
  let cut = text.slice(0, maxLength);
  // Don't split a surrogate pair (an emoji) in half.
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return cut.replace(/[\s·]+$/, "").trimEnd() + "…";
}
