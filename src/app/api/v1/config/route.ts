// GET /api/v1/config  public app settings (no sign-in): {success, realtime:
//     {privatePresence, privateCollab}}. The app joins presence:<noteId> and
//     the live-editing channel yjs:<noteId> exactly as the web does (private
//     when NEXT_PUBLIC_PRIVATE_REALTIME is on: one setting for both), so both
//     clients are always in the same channels.
import { json } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET() {
  const on = process.env.NEXT_PUBLIC_PRIVATE_REALTIME === "1";
  return json({ success: true, realtime: { privatePresence: on, privateCollab: on } });
}
