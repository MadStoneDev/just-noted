// The share sheet's wording (the web's share-note-button.tsx), tested.
import { env } from "@/lib/env";

/** A sharing refusal, said as the web says it. */
export function shareErrorText(error: string, body?: Record<string, unknown>): string {
  if (error === "UPGRADE_REQUIRED") return "Collaboration is a Scribe feature. Upgrade in Settings › Plan & usage.";
  if (error === "COLLAB_LIMIT") {
    const limit = typeof body?.limit === "number" ? body.limit : undefined;
    return `You've reached your collaborator limit${typeof limit === "number" ? ` (${limit})` : ""}. Upgrade for more.`;
  }
  return error || "Something went wrong. Try again.";
}

/** The note's share link (the web's /n/<shortcode>). */
export function shareLink(shortcode: string, base: string = env.webUrl): string {
  return `${base.replace(/\/+$/, "")}/n/${encodeURIComponent(shortcode)}`;
}
