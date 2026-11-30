// Plain-text rendering of a note body for read-only views where the editor
// isn't available (mobile milestone (a)). Unlike stripContentToText, which
// flattens everything to one line for previews and search, this keeps the
// note's line structure.

import type { ContentFormat } from "./combined-notes";
import { stripEmptyLineMarkers } from "./empty-line-marker";
import { decodeHtmlEntities } from "./html-utils";

const BLOCK_END = /<\/(?:p|div|h[1-6]|blockquote|pre|tr|ul|ol|table)>/gi;

function htmlToReadableText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "• ")
      .replace(/<\/li>/gi, "\n")
      .replace(/<hr\b[^>]*>/gi, "\n———\n")
      .replace(BLOCK_END, "\n\n")
      .replace(/<[^>]*>/g, ""),
  ).replace(/\u00a0/g, " ");
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Note body as readable plain text. Markdown is shown as written (it reads fine
 * as text), minus the empty-line markers, which become real blank lines. HTML
 * keeps its paragraphs, line breaks and list items; tags go and entities are
 * decoded.
 */
export function noteToReadableText(content: string | null | undefined, format: ContentFormat): string {
  if (!content) return "";
  if (format === "markdown") return tidy(stripEmptyLineMarkers(content, { keepLines: true }));
  return tidy(htmlToReadableText(content));
}
