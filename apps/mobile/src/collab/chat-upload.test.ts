import { describe, expect, it } from "vitest";
import { sendAttachment, type ChatUploadApi } from "./chat-upload";

const draft = { uri: "file:///p.jpg", kind: "image" as const, mime: "image/jpeg", size: 1234 };
const blob = { size: 1234 } as unknown as Blob;

function fakeApi(over: Partial<{ upload: unknown; send: unknown }> = {}) {
  const calls: unknown[] = [];
  const api: ChatUploadApi = {
    chat: {
      mediaUpload: async (noteId, input) => (calls.push(["upload", noteId, input]), (over.upload ?? { ok: true, status: 200, url: "https://r2/put", key: "chat/n1/k.jpg" }) as never),
      sendMedia: async (noteId, input) => (calls.push(["send", noteId, input]), (over.send ?? { ok: true, status: 200 }) as never),
    },
  };
  return { api, calls };
}

describe("sending a chat attachment (the web's two steps)", () => {
  it("asks for an upload URL, PUTs the file there, then posts it with the caption", async () => {
    const { api, calls } = fakeApi();
    const puts: unknown[] = [];
    const r = await sendAttachment(api, "n1", draft, "  look  ", {
      read: async (uri) => (puts.push(["read", uri]), blob),
      put: async (url, body, mime) => (puts.push(["put", url, body, mime]), { ok: true }),
    });
    expect(r).toEqual({ ok: true });
    expect(calls).toEqual([
      ["upload", "n1", { kind: "image", mime: "image/jpeg", size: 1234 }],
      ["send", "n1", { key: "chat/n1/k.jpg", kind: "image", mime: "image/jpeg", size: 1234, body: "look" }],
    ]);
    expect(puts).toEqual([["read", "file:///p.jpg"], ["put", "https://r2/put", blob, "image/jpeg"]]);
  });

  it("stops at the first failure with the reason, and never posts an upload that didn't land", async () => {
    const tooBig = await sendAttachment(fakeApi().api, "n1", { ...draft, size: 50 * 1024 * 1024 }, "");
    expect(tooBig).toEqual({ ok: false, error: "File is too large (max 8MB)" });

    const refused = fakeApi({ upload: { ok: false, status: 403, error: "Chat is read-only" } });
    expect(await sendAttachment(refused.api, "n1", draft, "")).toEqual({ ok: false, error: "Chat is read-only" });
    expect(refused.calls).toHaveLength(1);

    const failedPut = fakeApi();
    const r = await sendAttachment(failedPut.api, "n1", draft, "", { read: async () => blob, put: async () => ({ ok: false }) });
    expect(r).toEqual({ ok: false, error: "Upload failed" });
    expect(failedPut.calls).toHaveLength(1);

    const offline = fakeApi({ upload: { ok: false, status: 0, error: "Network request failed" } });
    expect(await sendAttachment(offline.api, "n1", draft, "")).toEqual({ ok: false, error: "Chat needs a connection. Try again when you're online." });
  });
});
