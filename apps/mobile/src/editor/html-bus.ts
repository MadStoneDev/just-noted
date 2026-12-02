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

// Chat quotes (the web's note-anchor-bridge): the chat asks the open editor
// for its selection as a quote, and to jump to a message's quote.
import type { ChatAnchor } from "@justnoted/editor-web/bridge";

interface AnchorApi {
  capture: (noteId: string) => Promise<ChatAnchor | null>;
  show: (noteId: string, anchor: ChatAnchor) => Promise<boolean>;
}
let anchors: AnchorApi | null = null;

export function registerAnchors(api: AnchorApi | null): void {
  anchors = api;
}

/** The open note's selection as a quote; null when nothing's selected, or the note isn't live. */
export function captureAnchor(noteId: string): Promise<ChatAnchor | null> {
  return anchors ? anchors.capture(noteId) : Promise.resolve(null);
}

/** Select and scroll to a quote in the open note; false when it can't be found. */
export function showAnchor(noteId: string, anchor: ChatAnchor): Promise<boolean> {
  return anchors ? anchors.show(noteId, anchor) : Promise.resolve(false);
}
