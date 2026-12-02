// GET /api/v1/config  public app settings (no sign-in): {success, realtime:
//     {privatePresence}}. The app joins presence:<noteId> exactly as the web
//     does (private when NEXT_PUBLIC_PRIVATE_REALTIME is on), so both clients
//     are always in the same channel.
import { json } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET() {
  return json({ success: true, realtime: { privatePresence: process.env.NEXT_PUBLIC_PRIVATE_REALTIME === "1" } });
}
