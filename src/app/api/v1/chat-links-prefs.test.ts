// The mobile API's link settings, recipient pin/hide/order, and chat routes
// (milestone e, closing round): the web's own server code (sharingOperation,
// setSharedNotePinned/Hidden, reorderSharedNotes, chatActions), run as the
// bearer caller, with statuses the app acts on.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ops: [] as any[],
  calls: [] as any[],
  answer: (_p: any): any => ({ success: true }),
  chat: (_name: string, ..._a: any[]): any => ({ success: true }),
  available: true,
}));

vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 1, resetAt: 0 })) }));
vi.mock("@/utils/supabase/server", () => ({
  runAsBearer: vi.fn(async (_c: unknown, fn: () => Promise<unknown>) => fn()),
  createServiceRoleClient: () => ({}),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) =>
        token === "good" ? { data: { user: { id: "u1" } }, error: null } : { data: { user: null }, error: { message: "bad" } },
    },
  }),
}));
vi.mock("@/app/actions/sharing", () => ({
  sharingOperation: vi.fn(async (p: any) => (state.ops.push(p), state.answer(p))),
  setSharedNotePinned: vi.fn(async (...a: any[]) => (state.calls.push(["pin", ...a]), { success: true })),
  setSharedNoteHidden: vi.fn(async (...a: any[]) => (state.calls.push(["hide", ...a]), { success: true })),
  reorderSharedNotes: vi.fn(async (...a: any[]) => (state.calls.push(["order", ...a]), { success: true })),
}));
vi.mock("@/app/actions/chatActions", () => {
  const chatFn = (name: string) => vi.fn(async (...a: any[]) => (state.calls.push([name, ...a]), state.chat(name, ...a)));
  return {
  noteChatAvailable: vi.fn(async () => state.available),
  getChatUnread: vi.fn(async () => 3),
  listChatMessages: chatFn("list"),
  sendChatMessage: chatFn("send"),
  sendChatMediaMessage: chatFn("sendMedia"),
  requestChatMediaUpload: chatFn("upload"),
  markChatRead: chatFn("read"),
  editChatMessage: chatFn("edit"),
  deleteOwnChatMessage: chatFn("delete"),
  getChatMediaUrl: chatFn("mediaUrl"),
  };
});

import * as link from "./notes/[id]/share/link/route";
import * as prefs from "./shared/[shortcode]/prefs/route";
import * as order from "./shared/order/route";
import * as chat from "./notes/[id]/chat/route";
import * as media from "./notes/[id]/chat/media/route";
import * as read from "./notes/[id]/chat/read/route";
import * as message from "./chat/[messageId]/route";
import * as messageMedia from "./chat/[messageId]/media/route";

const NOTE = "3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f60";
const MSG = "4f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f61";
const SC = "abc123XY";

function req(path: string, init: { method?: string; body?: unknown; token?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" };
  if (init.token !== null) headers.authorization = `Bearer ${init.token ?? "good"}`;
  return new Request(`http://localhost/api/v1${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}
const noteP = { params: Promise.resolve({ id: NOTE }) };
const scP = { params: Promise.resolve({ shortcode: SC }) };
const msgP = { params: Promise.resolve({ messageId: MSG }) };

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  state.ops = [];
  state.calls = [];
  state.answer = () => ({ success: true });
  state.chat = () => ({ success: true });
  state.available = true;
});

describe("PUT /notes/:id/share/link", () => {
  const put = (body: unknown, token?: string | null) => link.PUT(req(`/notes/${NOTE}/share/link`, { method: "PUT", body, token }), noteP);

  it("saves the link's settings as the web's share sheet does, and answers with the new state", async () => {
    state.answer = (p) => (p.operation === "getUsers" ? { success: true, linkPermission: "view", hasPassword: true } : { success: true });
    const r = await put({ linkPermission: "view", isAnonymous: true, password: "pw", expiresAt: "2027-01-31" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ linkPermission: "view", hasPassword: true });
    expect(state.ops[0]).toMatchObject({
      operation: "share",
      noteId: NOTE,
      isPublic: true,
      linkPermission: "view",
      isAnonymous: true,
      password: "pw",
      expiresAt: "2027-01-31T00:00:00.000Z",
      currentUserId: "u1",
      storage: "supabase",
    });
    expect(state.ops[0].username).toBeUndefined();
    expect(state.ops[1]).toMatchObject({ operation: "getUsers", noteId: NOTE });
  });

  it("no password field keeps the current one; null removes it; a Can edit link always shows the owner", async () => {
    await put({ linkPermission: "edit", isAnonymous: true, expiresAt: null });
    expect("password" in state.ops[0]).toBe(false);
    expect(state.ops[0]).toMatchObject({ linkPermission: "edit", isAnonymous: false, isPublic: true, expiresAt: null });
    state.ops = [];
    await put({ linkPermission: "off", password: null, expiresAt: null });
    expect(state.ops[0]).toMatchObject({ linkPermission: "off", isPublic: false, password: null });
  });

  it("refuses bad input and unauthenticated callers; plan limits are 403", async () => {
    expect((await put({ linkPermission: "published" })).status).toBe(400);
    expect((await put({ linkPermission: "view", expiresAt: "soon" })).status).toBe(400);
    expect((await put({ linkPermission: "view" }, null)).status).toBe(401);
    state.answer = () => ({ success: false, error: "UPGRADE_REQUIRED" });
    expect((await put({ linkPermission: "edit" })).status).toBe(403);
  });
});

describe("recipient pin, hide and order", () => {
  it("pins and hides in my own view", async () => {
    const patch = (body: unknown) => prefs.PATCH(req(`/shared/${SC}/prefs`, { method: "PATCH", body }), scP);
    expect((await patch({ source: "granted", pinned: true })).status).toBe(200);
    expect((await patch({ source: "granted", hidden: true })).status).toBe(200);
    expect((await patch({ source: "saved", pinned: false })).status).toBe(200);
    expect(state.calls).toEqual([
      ["pin", SC, "granted", true],
      ["hide", SC, true],
      ["pin", SC, "saved", false],
    ]);
    expect((await patch({ source: "saved", hidden: true })).status).toBe(400); // saved notes are removed, not hidden
    expect((await patch({ source: "granted" })).status).toBe(400);
    expect((await patch({ source: "mine", pinned: true })).status).toBe(400);
  });

  it("saves my manual order for one list", async () => {
    const put = (body: unknown) => order.PUT(req("/shared/order", { method: "PUT", body }));
    expect((await put({ source: "granted", shortcodes: [SC, "zzz999QQ"] })).status).toBe(200);
    expect(state.calls).toEqual([["order", "granted", [SC, "zzz999QQ"]]]);
    expect((await put({ source: "granted", shortcodes: ["bad!"] })).status).toBe(400);
  });
});

describe("chat", () => {
  it("lists a note's chat with whether I can send, and the unread count", async () => {
    state.chat = (n) => (n === "list" ? { success: true, canSend: true, messages: [{ id: MSG, body: "hi" }] } : { success: true });
    const r = await chat.GET(req(`/notes/${NOTE}/chat`), noteP);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ success: true, available: true, canSend: true, messages: [{ id: MSG, body: "hi" }], unread: 3 });
    const badge = await chat.GET(req(`/notes/${NOTE}/chat?unread=1`), noteP);
    expect(await badge.json()).toEqual({ success: true, available: true, unread: 3 });
    state.available = false;
    expect(await (await chat.GET(req(`/notes/${NOTE}/chat`), noteP)).json()).toMatchObject({ available: false, messages: [] });
    expect((await chat.GET(req(`/notes/${NOTE}/chat`, { token: null }), noteP)).status).toBe(401);
  });

  it("sends text (with a quote) and attachments; the web's refusals map to statuses", async () => {
    const post = (body: unknown) => chat.POST(req(`/notes/${NOTE}/chat`, { method: "POST", body }), noteP);
    const anchor = { relStart: "AQ==", relEnd: "Ag==", quote: "the text" };
    expect((await post({ body: "hello", anchor })).status).toBe(200);
    expect(state.calls.at(-1)).toEqual(["send", NOTE, "hello", anchor]);
    expect((await post({ key: `chat/${NOTE}/x.webp`, kind: "image", mime: "image/webp", size: 10, body: "cap" })).status).toBe(200);
    expect(state.calls.at(-1)).toEqual(["sendMedia", NOTE, { key: `chat/${NOTE}/x.webp`, kind: "image", mime: "image/webp", meta: { size: 10 }, body: "cap" }]);
    state.chat = () => ({ success: false, error: "Chat is read-only" });
    expect((await post({ body: "x" })).status).toBe(403);
    state.chat = () => ({ success: false, error: "You're sending messages too fast. Slow down a moment." });
    expect((await post({ body: "x" })).status).toBe(429);
    state.chat = () => ({ success: false, error: "Message is too long" });
    expect((await post({ body: "x" })).status).toBe(400);
    expect((await post({ anchor })).status).toBe(400);
  });

  it("asks for an upload URL; marks read; edits and deletes my message; fetches an attachment URL", async () => {
    state.chat = (n) => (n === "upload" ? { ok: true, url: "https://r2/put", key: "k" } : n === "mediaUrl" ? { ok: true, url: "https://r2/get", expiresInSeconds: 600 } : { success: true });
    const up = await media.POST(req(`/notes/${NOTE}/chat/media`, { method: "POST", body: { kind: "audio", mime: "audio/mp4", size: 100 } }), noteP);
    expect(await up.json()).toMatchObject({ success: true, url: "https://r2/put", key: "k" });
    expect((await read.POST(req(`/notes/${NOTE}/chat/read`, { method: "POST" }), noteP)).status).toBe(200);
    expect((await message.PATCH(req(`/chat/${MSG}`, { method: "PATCH", body: { body: "fixed" } }), msgP)).status).toBe(200);
    expect(state.calls.find((c) => c[0] === "edit")).toEqual(["edit", MSG, "fixed"]);
    expect((await message.DELETE(req(`/chat/${MSG}`, { method: "DELETE" }), msgP)).status).toBe(200);
    expect(await (await messageMedia.GET(req(`/chat/${MSG}/media`), msgP)).json()).toEqual({ success: true, url: "https://r2/get", expiresInSeconds: 600 });
    state.chat = () => ({ ok: false, error: "That file type isn’t supported" });
    expect((await media.POST(req(`/notes/${NOTE}/chat/media`, { method: "POST", body: { kind: "audio", mime: "audio/x", size: 1 } }), noteP)).status).toBe(400);
    expect((await message.PATCH(req("/chat/nope", { method: "PATCH", body: { body: "x" } }), { params: Promise.resolve({ messageId: "nope" }) })).status).toBe(400);
  });
});
