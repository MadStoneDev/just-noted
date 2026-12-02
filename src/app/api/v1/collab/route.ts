// The live-collaboration Yjs document (the web's /api/collab + saveCollabDoc),
// for the owner (noteId) or a recipient (shortcode):
// GET  /api/v1/collab?noteId=|shortcode=  {ok: true, state: base64 | null}
//      (null: no doc yet; the editor seeds it) or {ok: false} with 403 / 500.
//      Never confuse the two: a failed read taken for "no doc yet" would seed
//      a second copy of the body.
// POST /api/v1/collab  {noteId | shortcode, state}: merged into the stored doc
//      (lib/collab-merge.ts), never replacing it: {ok, state: merged}.
import { loadCollabState, saveCollabState } from "@/lib/collab-access";
import { fail, json, readJson, withUserScope } from "@/lib/api/v1";
import { parseCollabTarget } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

const MAX_STATE = 8 * 1024 * 1024;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const target = parseCollabTarget({ noteId: q.get("noteId") ?? undefined, shortcode: q.get("shortcode") ?? undefined });
  if (!target.ok) return fail(400, target.error);
  return withUserScope(req, "collab:load", async () => {
    const r = await loadCollabState(target.value);
    if (r.ok) return json(r);
    return json(r, r.reason === "forbidden" ? 403 : 500);
  });
}

export async function POST(req: Request) {
  const b = await readJson(req);
  if (!b) return fail(400, "Invalid body");
  const target = parseCollabTarget({ noteId: b.noteId, shortcode: b.shortcode });
  if (!target.ok) return fail(400, target.error);
  if (typeof b.state !== "string" || !b.state || b.state.length > MAX_STATE) return fail(400, "Invalid state");
  const state = b.state;
  return withUserScope(req, "collab:save", async (db) => {
    const r = await saveCollabState({ ...target.value, state }, { userId: db.userId });
    return json(r, r.ok ? 200 : 403);
  });
}
