// POST /api/v1/guest/move-to-account  {noteIds}: move guest notes into the
// signed-in account with the same ids (lib/guest-move.ts). Needs both the
// bearer token and the guest headers. Idempotent: resend after any failure.
import { moveGuestNotesToAccount, MOVE_MAX_NOTES } from "@/lib/guest-move";
import { authenticateGuest, GUEST_ID_HEADER, GUEST_SECRET_HEADER } from "@/lib/api/guest-auth";
import { fail, isNoteId, json, readJson, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withUser(req, "guest:move", async (db) => {
    const guestId = req.headers.get(GUEST_ID_HEADER) ?? "";
    const guest = await authenticateGuest(guestId, req.headers.get(GUEST_SECRET_HEADER) ?? "");
    if (!guest.ok) return fail(guest.status, guest.error);
    const b = await readJson(req);
    const ids = Array.isArray(b?.noteIds) ? (b!.noteIds as unknown[]).filter(isNoteId) : [];
    if (ids.length === 0 || ids.length > MOVE_MAX_NOTES) return fail(400, "Invalid noteIds");
    const r = await moveGuestNotesToAccount(db, guestId, ids);
    return json(r, r.success ? 200 : r.moved.length > 0 ? 207 : 500);
  });
}
