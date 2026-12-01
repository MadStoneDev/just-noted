// Note info and export (the note's "…" menu): counts, dates, and the text to
// share. Pure, so it's tested.
import { formatWhen, noteToReadableText, stripEmptyLineMarkers, stripMarkdownToText, type CombinedNote } from "@justnoted/core";

/** The web's word count (src/utils/word-count.ts countWordsInContent), so both say the same. */
export function countWords(content: string): number {
  const text = stripEmptyLineMarkers(content || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[#*_~`>\-\[\]]/g, " ");
  return text.split(/\s+/).filter(Boolean).length;
}

/** Plain text that keeps the note's lines (Markdown syntax removed line by line). */
export function plainTextLines(content: string, format: "markdown" | "html"): string {
  const readable = noteToReadableText(content, format);
  if (format === "html") return readable;
  return readable
    .split("\n")
    .filter((l) => !/^\s*(`{3}|~{3})/.test(l))
    .map((l) => (l.trim() ? stripMarkdownToText(l) : ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface NoteInfo {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  created: string;
  edited: string;
}

/** Counted on the readable text (no Markdown syntax), like the web's word count. */
export function noteInfo(note: Pick<CombinedNote, "content" | "contentFormat" | "createdAt" | "updatedAt">, now = Date.now()): NoteInfo {
  const fmt = note.contentFormat === "html" ? "html" : "markdown";
  const text = plainTextLines(note.content ?? "", fmt);
  const words = countWords(note.content ?? "");
  return {
    words,
    characters: [...text].length,
    charactersNoSpaces: [...text.replace(/\s/g, "")].length,
    created: formatWhen(note.createdAt, { time: true, now }),
    edited: formatWhen(note.updatedAt, { time: true, now }),
  };
}

export type ExportFormat = "markdown" | "text";

/** What the share sheet gets: Markdown (title as a heading) or plain text. */
export function exportNote(note: Pick<CombinedNote, "title" | "content" | "contentFormat">, format: ExportFormat): { title: string; message: string } {
  const title = note.title?.trim() || "Untitled";
  const fmt = note.contentFormat === "html" ? "html" : "markdown";
  if (format === "text") {
    const body = plainTextLines(note.content ?? "", fmt);
    return { title, message: body ? `${title}\n\n${body}` : title };
  }
  const md = fmt === "markdown" ? (note.content ?? "").trim() : noteToReadableText(note.content ?? "", fmt).trim();
  return { title, message: md ? `# ${title}\n\n${md}` : `# ${title}` };
}

/** A one-line snippet of a version (the web's versionSnippet). */
export function versionSnippet(v: { content: string; contentFormat: "markdown" | "html" }, max = 120): string {
  const t = noteToReadableText(v.content, v.contentFormat).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
