// Version history, shared by the server actions (cookie session,
// src/app/actions/versionActions.ts) and the mobile API (bearer token,
// /api/v1/notes/:id/versions). One copy of the plan rules: the autosave cap
// and its trim policy, and the Scribe-only date range filter.
//
// Each function takes `auth` (see lib/notes-service.ts). Not a "use server"
// file: these must never be callable from the browser with an arbitrary `auth`.

import { getUserTier } from "@/lib/subscription";
import { PLANS, autosaveTrimCount, versionTrimEnabled } from "@/lib/plans";
import type { NoteAuth } from "@/lib/notes-service";

export type VersionReason = "autosave" | "conflict" | "legacy" | "transfer" | "safety";

export interface VersionRow {
  id: string;
  title: string;
  content: string;
  content_format: string;
  created_at: string;
}

export async function saveVersion(
  auth: NoteAuth,
  noteId: string,
  title: string,
  content: string,
  contentFormat: string = "markdown",
  reason: VersionReason = "autosave",
  noteVersion?: number,
): Promise<{ success: boolean }> {
  try {
    const { supabase, userId } = await auth();

    // Cap only the routine AUTOSAVE snapshots, by plan (50 Draft / 200 Scribe).
    // Conflict / legacy / transfer snapshots are rare and important — they are
    // never pruned, so a burst of conflicts can't push real edit history out of
    // the window. On downgrade the cap simply drops, so a former Scribe's oldest
    // autosaves are trimmed back toward 50 gradually as new autosaves arrive
    // (nothing is deleted up front).
    // Paused by default (see versionTrimEnabled): nothing is trimmed until
    // VERSION_HISTORY_TRIM_ENABLED=true.
    if (reason === "autosave" && versionTrimEnabled()) {
      const tier = await getUserTier(supabase, userId);
      const cap = PLANS[tier].limits.autosaveVersionCap;

      const { data: existing } = await supabase
        .from("note_versions")
        .select("id")
        .eq("note_id", noteId)
        .eq("author", userId)
        .eq("reason", "autosave")
        .order("created_at", { ascending: false });

      const trim = existing ? autosaveTrimCount(existing.length, cap) : 0;
      if (trim > 0) {
        // Delete the oldest `trim`; the incoming insert makes the total exactly cap.
        const toDelete = existing!.slice(cap - 1).map((v: { id: string }) => v.id);
        await supabase.from("note_versions").delete().in("id", toDelete);
      }
    }

    const { error } = await supabase.from("note_versions").insert({
      note_id: noteId,
      author: userId,
      title,
      content,
      content_format: contentFormat,
      reason,
      note_version: noteVersion ?? null,
    });

    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error("Failed to save version:", error);
    return { success: false };
  }
}

export async function getVersions(
  auth: NoteAuth,
  noteId: string,
  range?: { from?: string | null; to?: string | null },
): Promise<{ success: boolean; versions: VersionRow[]; canFilter: boolean; failed?: true }> {
  try {
    const { supabase, userId } = await auth();
    const tier = await getUserTier(supabase, userId);
    const plan = PLANS[tier];
    // The date/time range filter is a Scribe feature. Draft users still see all
    // of their versions (up to the cap); a range passed by a non-Scribe is
    // ignored server-side so the feature can't be used off-plan.
    const canFilter: boolean = plan.features.versionHistoryRangeFilter;

    let query = supabase
      .from("note_versions")
      .select("id, title, content, content_format, created_at")
      .eq("note_id", noteId)
      .eq("author", userId)
      .order("created_at", { ascending: false })
      .limit(plan.limits.autosaveVersionCap);

    if (canFilter && range?.from) query = query.gte("created_at", range.from);
    if (canFilter && range?.to) query = query.lte("created_at", range.to);

    const { data, error } = await query;

    if (error) throw error;
    return { success: true, versions: (data as VersionRow[]) || [], canFilter };
  } catch (error) {
    console.error("Failed to get versions:", error);
    // The web shows an empty history on a failure; `failed` lets the API
    // answer 500 instead, so the app can tell "none" from "couldn't load".
    return { success: true, versions: [], canFilter: false, failed: true };
  }
}
