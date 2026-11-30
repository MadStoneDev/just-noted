// GET  /api/v1/guest/recovery-key  {exists}: whether this guest has a key
// POST /api/v1/guest/recovery-key  create or regenerate; the key is returned once
import * as recovery from "@/lib/guest-recovery";
import { json, resultResponse, withGuest } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withGuest(req, "recovery:status", async (guestId) =>
    json({ success: true, ...(await recovery.getRecoveryStatus(guestId)) }),
  );
}

export async function POST(req: Request) {
  return withGuest(req, "recovery:create", async (guestId) => {
    const r = await recovery.createRecoveryKey(guestId);
    return resultResponse(r.success ? r : { ...r, error: r.error ?? "unavailable" });
  });
}
