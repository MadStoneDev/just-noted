// The mobile API's sharing, shared-note and collab routes (milestone e): the
// web's own server code (sharingOperation, getSharedWithMe, loadCollabState /
// saveCollabState), run as the bearer caller, with HTTP statuses the app acts on.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ops: [] as any[],
  answer: (_p: any): any => ({ success: true }),
  scoped: [] as unknown[],
  collabLoad: (_t: any): any => ({ ok: true, state: null }),
  collabSaves: [] as any[],
}));

vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/rate-limit", () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 1, resetAt: 0 })) }));
vi.mock("@/utils/supabase/server", () => ({
  runAsBearer: vi.fn(async (client: unknown, fn: () => Promise<unknown>) => (state.scoped.push(client), fn())),
  createServiceRoleClient: () => ({}),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    marker: "bearer-client",
    auth: {
      getUser: async (token: string) =>
        token === "good" ? { data: { user: { id: "u1" } }, error: null } : { data: { user: null }, error: { message: "bad" } },
    },
  }),
}));
vi.mock("@/app/actions/sharing", () => ({
  sharingOperation: vi.fn(async (p: any) => (state.ops.push(p), state.answer(p))),
  getSharedWithMe: vi.fn(async () => ({ success: true, notes: [{ shortcode: "abc123XY", title: "T", source: "granted", owner: "ann" }] })),
}));
vi.mock("@/lib/collab-access", () => ({
  loadCollabState: vi.fn(async (t: any) => state.collabLoad(t)),
  saveCollabState: vi.fn(async (t: any, caller: any) => (state.collabSaves.push({ t, caller }), { ok: true, state: "MERGED" })),
}));

import * as share from "../notes/[id]/share/route";
import * as people from "../notes/[id]/share/people/route";
import * as list from "./route";
import * as one from "./[shortcode]/route";
import * as collab from "../collab/route";
import * as config from "../config/route";

const NOTE = "3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f60";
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
const noteParams = { params: Promise.resolve({ id: NOTE }) };
const scParams = { params: Promise.resolve({ shortcode: SC }) };

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  state.ops = [];
  state.scoped = [];
  state.collabSaves = [];
  state.answer = () => ({ success: true });
  state.collabLoad = () => ({ ok: true, state: null });
});

describe("/api/v1 sharing", () => {
  it("needs a bearer token; runs the web's code as the caller", async () => {
    expect((await share.GET(req(`/notes/${NOTE}/share`, { token: null }), noteParams)).status).toBe(401);
    expect((await share.GET(req(`/notes/${NOTE}/share`, { token: "bad" }), noteParams)).status).toBe(401);
    state.answer = () => ({ success: true, users: [{ username: "bob", role: "edit" }], linkPermission: "off", canCollaborate: true, maxCollaborators: 5 });
    const r = await share.GET(req(`/notes/${NOTE}/share`), noteParams);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ users: [{ username: "bob", role: "edit" }] });
    expect(state.ops[0]).toMatchObject({ operation: "getUsers", noteId: NOTE, currentUserId: "u1" });
    expect(state.scoped).toEqual([expect.objectContaining({ marker: "bearer-client" })]);
  });

  it("shares by email with a role, with the web's plan limits as 403s", async () => {
    const add = (body: unknown) => share.POST(req(`/notes/${NOTE}/share`, { method: "POST", body }), noteParams);
    expect((await add({ email: "B@Example.com", role: "edit" })).status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "share", noteId: NOTE, username: "B@Example.com", role: "edit", storage: "supabase", isPublic: false });
    expect((await add({ email: "nope", role: "edit" })).status).toBe(400);
    expect((await add({ email: "b@example.com", role: "owner" })).status).toBe(400);
    state.answer = () => ({ success: false, error: "UPGRADE_REQUIRED", reason: "collaborate" });
    expect((await add({ email: "b@example.com", role: "edit" })).status).toBe(403);
    state.answer = () => ({ success: false, error: "COLLAB_LIMIT", limit: 1 });
    const lim = await add({ email: "b@example.com", role: "edit" });
    expect(lim.status).toBe(403);
    expect(await lim.json()).toMatchObject({ error: "COLLAB_LIMIT", limit: 1 });
    state.answer = () => ({ success: false, error: "No JustNoted account uses that email" });
    expect((await add({ email: "x@example.com", role: "view" })).status).toBe(404);
  });

  it("changes a role by handle, removes a person, stops sharing", async () => {
    expect((await share.POST(req(`/notes/${NOTE}/share`, { method: "POST", body: { username: "@bob", role: "view" } }), noteParams)).status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "share", username: "bob", role: "view" });
    expect((await people.DELETE(req(`/notes/${NOTE}/share/people?username=bob`, { method: "DELETE" }), noteParams)).status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "removeUser", noteId: NOTE, username: "bob" });
    expect((await people.DELETE(req(`/notes/${NOTE}/share/people`, { method: "DELETE" }), noteParams)).status).toBe(400);
    expect((await share.DELETE(req(`/notes/${NOTE}/share`, { method: "DELETE" }), noteParams)).status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "stopSharing", noteId: NOTE });
  });

  it("notes shared with me, with their owner", async () => {
    const r = await list.GET(req("/shared"));
    expect(r.status).toBe(200);
    expect((await r.json()).notes[0]).toMatchObject({ shortcode: SC, owner: "ann" });
  });

  it("opens a shared note; no access is 403/404, never a 500", async () => {
    state.answer = () => ({ success: true, note: { id: NOTE, title: "T", content: "c", canEdit: true, authorUsername: "ann" } });
    const r = await one.GET(req(`/shared/${SC}`), scParams);
    expect(r.status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "getByShortcode", shortcode: SC });
    state.answer = () => ({ success: false, error: "You don't have access to this note" });
    expect((await one.GET(req(`/shared/${SC}`), scParams)).status).toBe(403);
    state.answer = () => ({ success: false, error: "Shared note not found" });
    expect((await one.GET(req(`/shared/${SC}`), scParams)).status).toBe(404);
    state.answer = () => ({ success: false, error: "PASSWORD_REQUIRED", requiresPassword: true });
    expect((await one.GET(req(`/shared/${SC}`), scParams)).status).toBe(403);
    expect((await one.GET(req("/shared/x!"), { params: Promise.resolve({ shortcode: "x!" }) })).status).toBe(400);
  });

  it("an editor's save goes through saveSharedNote; a viewer's is refused", async () => {
    const save = (body: unknown) => one.PATCH(req(`/shared/${SC}`, { method: "PATCH", body }), scParams);
    expect((await save({ title: "T", content: "new text" })).status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "saveSharedNote", shortcode: SC, title: "T", content: "new text", contentFormat: "markdown", currentUserId: "u1" });
    expect((await save({ title: "T" })).status).toBe(400);
    // A body edit without a rename leaves the note's title alone.
    expect((await save({ content: "more text" })).status).toBe(200);
    expect(state.ops.at(-1)).toMatchObject({ operation: "saveSharedNote", content: "more text" });
    expect((state.ops.at(-1) as { title?: string }).title).toBeUndefined();
    state.answer = () => ({ success: false, error: "You don't have edit access to this note" });
    expect((await save({ title: "T", content: "x" })).status).toBe(403);
  });
});

describe("/api/v1/collab", () => {
  it("loads the doc by note id or shortcode; no doc yet is ok with null; refused is 403", async () => {
    const r = await collab.GET(req(`/collab?noteId=${NOTE}`));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, state: null });
    state.collabLoad = () => ({ ok: false, reason: "forbidden" });
    expect((await collab.GET(req(`/collab?shortcode=${SC}`))).status).toBe(403);
    state.collabLoad = () => ({ ok: false, reason: "error" });
    expect((await collab.GET(req(`/collab?noteId=${NOTE}`))).status).toBe(500);
    expect((await collab.GET(req("/collab"))).status).toBe(400);
  });

  it("saves (merges) the doc as the caller", async () => {
    const r = await collab.POST(req("/collab", { method: "POST", body: { shortcode: SC, state: "AAEC" } }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, state: "MERGED" });
    expect(state.collabSaves[0]).toEqual({ t: { shortcode: SC, state: "AAEC" }, caller: { userId: "u1" } });
    expect((await collab.POST(req("/collab", { method: "POST", body: { noteId: NOTE } }))).status).toBe(400);
  });
});

describe("/api/v1/config", () => {
  it("says whether presence channels are private, as the web joins them", async () => {
    delete process.env.NEXT_PUBLIC_PRIVATE_REALTIME;
    expect(await (await config.GET()).json()).toMatchObject({ success: true, realtime: { privatePresence: false, privateCollab: false } });
    process.env.NEXT_PUBLIC_PRIVATE_REALTIME = "1";
    expect(await (await config.GET()).json()).toMatchObject({ success: true, realtime: { privatePresence: true, privateCollab: true } });
    delete process.env.NEXT_PUBLIC_PRIVATE_REALTIME;
  });

  it("speakNote: off in production until SPEAK_NOTE=1, read per request (no rebuild)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SPEAK_NOTE", "");
    expect(await (await config.GET()).json()).toMatchObject({ speakNote: false });
    vi.stubEnv("SPEAK_NOTE", "1");
    expect(await (await config.GET()).json()).toMatchObject({ speakNote: true });
    vi.unstubAllEnvs();
  });
});
