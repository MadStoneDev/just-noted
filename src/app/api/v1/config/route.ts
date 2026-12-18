// GET /api/v1/config  public app settings (no sign-in): {success, realtime:
//     {privatePresence, privateCollab}, iap: {ios, android}, speakNote}.
//   realtime: the app joins presence:<noteId> and the live-editing channel
//     yjs:<noteId> exactly as the web does (private when
//     NEXT_PUBLIC_PRIVATE_REALTIME is on: one setting for both), so both
//     clients are always in the same channels.
//   iap: in-app purchase of Scribe, per platform (IAP_IOS=1, IAP_ANDROID=1;
//     docs/mobile/PLAN.md §5). Off: no paywall, no prices and no buy buttons
//     in the app; existing subscribers from any source keep Scribe.
//   speakNote: "Speak a note" in the app (SPEAK_NOTE=1). Off: no mic button on
//     the notes list or in the formatting bar.
import { json } from "@/lib/api/v1";
import { iapConfig } from "@/lib/billing-status";
import { speakNoteOn } from "@/lib/speak-note";

export const dynamic = "force-dynamic";

export async function GET() {
  const on = process.env.NEXT_PUBLIC_PRIVATE_REALTIME === "1";
  return json({ success: true, realtime: { privatePresence: on, privateCollab: on }, iap: iapConfig(), speakNote: speakNoteOn() });
}
