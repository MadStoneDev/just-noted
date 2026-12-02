// Collab chat in the app (milestone e): the web's rules and wording
// (src/components/note-chat-panel.tsx, src/app/actions/chatActions.ts,
// src/lib/chat-media.ts). Pure, so they're tested.
import type { ChatAnchor, ChatMessage } from "@justnoted/api-client";
import { formatWhen } from "@justnoted/core";

export const CHAT_MAX_BODY = 4000;

/** One attachment held in the composer until Send (the web's MediaDraft). */
export interface ChatDraft {
  uri: string;
  kind: "image" | "gif" | "audio";
  mime: string;
  size: number;
  /** Audio: how long, for the preview. */
  durationMs?: number;
}

export interface ComposerState {
  text: string;
  draft: ChatDraft | null;
  editing: ChatMessage | null;
  sending: boolean;
  uploading: boolean;
  recording: boolean;
}

/** Send is on when there's text or an attachment and nothing is in flight (the web's button). */
export function canSubmit(c: ComposerState): boolean {
  if (c.sending || c.uploading || c.recording) return false;
  if (c.editing) return !!c.text.trim();
  return !!c.text.trim() || !!c.draft;
}

/** What the composer's field says (the web's placeholder). */
export function composerPlaceholder(c: Pick<ComposerState, "uploading" | "recording" | "draft">): string {
  if (c.uploading) return "Uploading…";
  if (c.recording) return "Recording…";
  if (c.draft) return "Add a caption, or just send…";
  return "Message…";
}

/** A message's text checked as the server will (it says the same). Null: fine. */
export function textError(text: string): string | null {
  const t = text.trim();
  if (!t) return "Message is empty";
  if (t.length > CHAT_MAX_BODY) return "Message is too long";
  return null;
}

/** A failed chat call, said plainly: offline, or the server's own words. */
export function chatErrorText(r: { status: number; error?: string }, fallback: string): string {
  if (r.status === 0 || r.status >= 500) return "Chat needs a connection. Try again when you're online.";
  return r.error || fallback;
}

/** The time under a message (the web's formatWhen with the time). */
export function messageTime(iso: string, now?: number): string {
  return formatWhen(iso, { time: true, now });
}

/** A picked photo: a GIF is sent as is (it stays animated); anything else is re-encoded to JPEG (strips EXIF). */
export function pickedImageKind(mime: string | null | undefined, fileName?: string | null): "gif" | "image" {
  const m = (mime ?? "").toLowerCase();
  if (m === "image/gif" || /\.gif$/i.test(fileName ?? "")) return "gif";
  return "image";
}

/** Recorded audio from the phone (AAC in an MP4 container): the server's allowed audio/mp4. */
export const RECORDING_MIME = "audio/mp4";

/** The web's sizes (lib/chat-media.ts), checked before uploading so the error is immediate. */
const MB = 1024 * 1024;
const MAX_BYTES = { image: 8 * MB, gif: 12 * MB, audio: 16 * MB } as const;
export function draftError(d: Pick<ChatDraft, "kind" | "size">): string | null {
  if (!Number.isFinite(d.size) || d.size <= 0) return "Empty file";
  const max = MAX_BYTES[d.kind];
  if (d.size > max) return `File is too large (max ${Math.round(max / MB)}MB)`;
  return null;
}

/** "0:07" for a recording. */
export function durationLabel(ms: number | undefined): string {
  const s = Math.max(0, Math.round((ms ?? 0) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The quote shown above a message or in the composer: one short line. */
export function quoteText(a: ChatAnchor): string {
  return a.quote.replace(/\s+/g, " ").trim();
}
