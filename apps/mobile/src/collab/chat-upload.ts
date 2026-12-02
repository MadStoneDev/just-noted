// Sending a chat attachment (the web's uploadDraft): ask the server for an
// upload URL, PUT the file there, then post the message with the caption.
// Pure (the API client and file I/O are passed in), so it's tested.
import type { ApiResult, ChatAnchor, ChatMessage } from "@justnoted/api-client";
import { chatErrorText, draftError, type ChatDraft } from "./chat-rules";

type R<T> = Promise<ApiResult<T>>;
/** The part of the API client this needs. */
export interface ChatUploadApi {
  chat: {
    mediaUpload: (noteId: string, input: { kind: ChatDraft["kind"]; mime: string; size: number }) => R<{ url: string; key: string }>;
    sendMedia: (noteId: string, input: { key: string; kind: ChatDraft["kind"]; mime: string; size: number; body: string | null }) => R<object>;
  };
}
export type { ChatAnchor, ChatMessage };

/** The file's bytes for the upload. */
export type ReadFile = (uri: string) => Promise<Blob>;
const readFile: ReadFile = async (uri) => (await fetch(uri)).blob();
export type PutFile = (url: string, body: Blob, mime: string) => Promise<{ ok: boolean }>;
const putFile: PutFile = async (url, body, mime) => {
  const r = await fetch(url, { method: "PUT", body, headers: { "Content-Type": mime } });
  return { ok: r.ok };
};

/** Upload a staged attachment, then post it with the field's text as its caption (the web's uploadDraft). */
export async function sendAttachment(
  api: ChatUploadApi,
  noteId: string,
  d: ChatDraft,
  caption: string,
  io: { read?: ReadFile; put?: PutFile } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  const bad = draftError(d);
  if (bad) return { ok: false, error: bad };
  const req = await api.chat.mediaUpload(noteId, { kind: d.kind, mime: d.mime, size: d.size });
  if (!req.ok || !req.url || !req.key) return { ok: false, error: chatErrorText(req as ApiResult<object>, "Couldn't start the upload") };
  try {
    const body = await (io.read ?? readFile)(d.uri);
    const put = await (io.put ?? putFile)(req.url, body, d.mime);
    if (!put.ok) return { ok: false, error: "Upload failed" };
  } catch {
    return { ok: false, error: "Upload failed" };
  }
  const res = await api.chat.sendMedia(noteId, { key: req.key, kind: d.kind, mime: d.mime, size: d.size, body: caption.trim() || null });
  if (!res.ok) return { ok: false, error: chatErrorText(res, "Couldn't send the attachment") };
  return { ok: true };
}
