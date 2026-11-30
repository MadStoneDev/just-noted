// POST /api/v1/guest/recover  {key}: look up the guest id for a recovery key.
// On a match the calling device's secret is added to that guest id (so the
// phone can use it from now on), and the id is returned. The caller
// authenticates with its OWN current guest id + secret; rate-limited per IP
// inside recoverWithKey as on the web.
import * as recovery from "@/lib/guest-recovery";
import { grantGuestSecret } from "@/lib/api/guest-auth";
import { clientIp, fail, json, readJson, withGuest } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withGuest(req, "recovery:recover", async (_guestId, secret) => {
    const b = await readJson(req);
    if (!b || typeof b.key !== "string") return fail(400, "That recovery key isn't valid.");
    const r = await recovery.recoverWithKey(b.key, clientIp(req));
    if (!r.success || !r.anonId) return json({ success: false, error: r.error }, 400);
    try {
      await grantGuestSecret(r.anonId, secret);
    } catch {
      return fail(503, "Couldn't recover right now. Please try again.");
    }
    return json({ success: true, guestId: r.anonId });
  });
}
