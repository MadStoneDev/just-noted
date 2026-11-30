// POST /api/v1/guest/merge  {fromGuestId}: after a recovery, move the device's
// own (previous) guest notes into the recovered guest id given in the headers,
// then discard the old id (mergeDeviceNotes, as on the web). The device secret
// must be valid for BOTH ids.
import * as recovery from "@/lib/guest-recovery";
import { authenticateGuest } from "@/lib/api/guest-auth";
import { fail, readJson, resultResponse, withGuest } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withGuest(req, "recovery:merge", async (toGuestId, secret) => {
    const b = await readJson(req);
    const from = typeof b?.fromGuestId === "string" ? b.fromGuestId : "";
    const fromAuth = await authenticateGuest(from, secret);
    if (!fromAuth.ok) return fail(fromAuth.status, fromAuth.error);
    const r = await recovery.mergeDeviceNotes(from, toGuestId);
    return resultResponse(r.success ? r : { ...r, error: r.error ?? "unavailable" });
  });
}
