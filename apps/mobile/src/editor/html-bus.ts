// The open note as HTML, from the editor (PDF and print). The editor
// registers how to ask its WebView; the "…" menu asks through here.
type Ask = (noteId: string) => Promise<string | null>;
let asker: Ask | null = null;

export function registerHtmlExport(fn: Ask | null): void {
  asker = fn;
}

export function noteHtml(noteId: string): Promise<string | null> {
  return asker ? asker(noteId) : Promise.resolve(null);
}
