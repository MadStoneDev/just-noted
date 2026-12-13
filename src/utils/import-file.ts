// src/utils/import-file.ts
// Reads dropped or picked plain-text files (.txt / .md) into note-ready content.

export interface ImportedFile {
  title: string;
  content: string;
}

export interface ImportResult {
  imported: ImportedFile[];
  rejected: string[];
}

const MAX_FILE_SIZE = 2 * 1024 * 1024; // 2 MB
const IMPORTABLE_EXTENSIONS = /\.(md|markdown|mdown|mkd|txt|text)$/i;
const IMPORTABLE_MIME = /^text\/(markdown|x-markdown|plain)$/i;

/** Accept attribute for <input type="file"> and matching mime sniffing. */
export const IMPORT_ACCEPT =
  ".md,.markdown,.mdown,.mkd,.txt,.text,text/markdown,text/plain";

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, "").trim();
}

/**
 * Letters and digits only, lowercased: how a file name and a title compare.
 * Two ways, since exports spell accents differently: the single-note export's
 * slug drops them ("Belém" → "bel-m"), a file name written by hand or the
 * account ZIP keeps them (folded here: "belem").
 */
function titleKeys(s: string): string[] {
  const lower = s.toLowerCase();
  return [lower.replace(/[^a-z0-9]/g, ""), lower.normalize("NFKD").replace(/[^a-z0-9]/g, "")];
}

/**
 * Does `line` (the file's first line) name the same note as `fileTitle` (its
 * name)? Our exports name the file after the title: slugified and cut at 60
 * characters for one note (export-note.ts), cleaned and cut at 80 in the
 * account ZIP (export-runner.ts), with " (2)" on a name used twice.
 */
function namesMatch(line: string, fileTitle: string): boolean {
  const fileKeys = titleKeys(fileTitle.replace(/\s*\(\d+\)$/, ""));
  return titleKeys(line).some((l) =>
    fileKeys.some((f) => !!l && !!f && (l === f || (f.length >= 30 && l.startsWith(f)))), // a long title, its file name cut short
  );
}

/**
 * The note a file becomes. The title is the file's name; but when the file
 * opens with that same title (a JustNoted export: "# Title" in Markdown, the
 * title on its own line in plain text), that line becomes the title, exactly
 * as written, and is taken out of the body, so the note doesn't show its
 * title twice. Any other first line is kept.
 */
export function importedNote(fileName: string, text: string): ImportedFile {
  const fileTitle = stripExtension(fileName) || "Imported note";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  const first = lines[i] ?? "";
  const isText = /\.(txt|text)$/i.test(fileName);
  let title: string | null = null;
  const h1 = /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(first);
  if (h1 && namesMatch(h1[1], fileTitle)) title = h1[1].trim();
  // Plain text: the title alone on the first line, then an empty line.
  else if (isText && first.trim() && (lines[i + 1] ?? "").trim() === "" && namesMatch(first, fileTitle)) title = first.trim();
  if (title === null) return { title: fileTitle, content: text };
  let j = i + 1;
  while (j < lines.length && lines[j].trim() === "") j++;
  return { title, content: lines.slice(j).join("\n").replace(/\n+$/, "") };
}

function isImportable(file: File): boolean {
  if (IMPORTABLE_EXTENSIONS.test(file.name)) return true;
  // Some drops (e.g. from other apps) carry a mime type but a generic name.
  if (file.type && IMPORTABLE_MIME.test(file.type)) return true;
  return false;
}

export async function readImportableFiles(
  files: FileList | File[],
): Promise<ImportResult> {
  const imported: ImportedFile[] = [];
  const rejected: string[] = [];

  for (const file of Array.from(files)) {
    if (!isImportable(file) || file.size > MAX_FILE_SIZE) {
      rejected.push(file.name);
      continue;
    }

    try {
      const text = await file.text();
      imported.push(importedNote(file.name, text));
    } catch {
      rejected.push(file.name);
    }
  }

  return { imported, rejected };
}
