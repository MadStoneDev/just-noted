// A note as a printable page (PDF and print, milestone e): the editor's own
// rendering of the note (its schema's HTML) in a plain, print-friendly page.
// Pure, so it's tested.

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function printableHtml(title: string, bodyHtml: string): string {
  const t = escape(title.trim() || "Untitled");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title><style>
@page { margin: 18mm 16mm; }
body { font-family: Newsreader, Georgia, "Times New Roman", serif; font-size: 12pt; line-height: 1.55; color: #111; }
h1.jn-title { font-size: 22pt; line-height: 1.15; margin: 0 0 14pt; }
h1 { font-size: 18pt; } h2 { font-size: 15pt; } h3 { font-size: 13pt; }
h1, h2, h3 { line-height: 1.25; margin: 16pt 0 6pt; page-break-after: avoid; }
p { margin: 0 0 8pt; }
a { color: #0b7d78; }
blockquote { margin: 0 0 8pt; padding-left: 10pt; border-left: 3px solid #ccc; color: #444; }
code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 10pt; background: #f2f2f2; padding: 0 2pt; border-radius: 2pt; }
pre { background: #f6f6f6; padding: 8pt; border-radius: 4pt; white-space: pre-wrap; page-break-inside: avoid; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; margin: 0 0 8pt; }
th, td { border: 1px solid #ccc; padding: 3pt 6pt; text-align: left; }
hr { border: none; border-top: 1px solid #ccc; margin: 12pt 0; }
li[data-item-type="task"] { list-style: none; position: relative; }
li[data-item-type="task"]::before { content: "☐"; position: absolute; left: -16pt; }
li[data-item-type="task"][data-checked="true"]::before { content: "☑"; }
li[data-item-type="task"][data-checked="true"] > * { text-decoration: line-through; color: #777; }
mark { background: #fff3a3; }
img { max-width: 100%; }
</style></head><body><h1 class="jn-title">${t}</h1>${bodyHtml}</body></html>`;
}

/** A file name for the PDF: the title, safe for every file system. */
export function pdfFileName(title: string): string {
  const base = (title.trim() || "Untitled").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${base || "Untitled"}.pdf`;
}
