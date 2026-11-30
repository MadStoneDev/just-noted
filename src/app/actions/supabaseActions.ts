"use server";

import { createClient, createServiceRoleClient } from "@/utils/supabase/server";
import { CombinedNote, supabaseToCombi } from "@/types/combined-notes";
import * as noteService from "@/lib/notes-service";
import type { UpdateNoteResult } from "@/lib/notes-service";
import type { SubscriptionTier } from "@/types/subscription";
import { resolvePlanTier } from "@/lib/subscription";
import {
  DEFAULT_SCRIBE_RETENTION_DAYS,
  isScribeRetentionDays,
  resolveRetentionDays,
} from "@/lib/retention";

// ===========================
// AUTHENTICATION HELPER
// ===========================
async function getAuthenticatedUser() {
  const supabase = await createClient();
  const { data: authData, error } = await supabase.auth.getUser();

  if (error || !authData.user?.id) {
    throw new Error("User not authenticated");
  }

  return { supabase, userId: authData.user.id };
}

// ===========================
// LEGACY QUEUE ENTRIES
// ===========================
const NOTE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Owners of the given notes, as far as this session may read them (RLS: its
 * own notes), trashed ones included. For offline-queue entries queued by older
 * builds without an account tag: the client replays one only for the account
 * that owns its note. Notes this session can't read are simply absent — it
 * learns nothing about other accounts' notes.
 */
export const getCloudNoteOwners = async (
  noteIds: string[],
): Promise<{ success: true; owners: Record<string, string> } | { success: false; error: string }> => {
  try {
    const ids = [...new Set(noteIds)].filter((id) => typeof id === "string" && NOTE_ID_RE.test(id)).slice(0, 500);
    const { supabase } = await getAuthenticatedUser();
    if (ids.length === 0) return { success: true, owners: {} };
    const { data, error } = await supabase.from("notes").select("id, author").in("id", ids);
    if (error) return { success: false, error: error.message };
    const owners: Record<string, string> = {};
    for (const row of (data ?? []) as { id: string; author: string | null }[]) {
      if (row.author) owners[row.id] = row.author;
    }
    return { success: true, owners };
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : "Failed to look up note owners" };
  }
};

// ===========================
// NOTE OPERATIONS
// ===========================
// The bodies live in lib/notes-service.ts, shared with the mobile API
// (/api/v1/notes). Each action passes the cookie session as `auth`.
type UpdateNoteOpts = NonNullable<Parameters<typeof noteService.updateNote>[5]>;

export const createNote = async (newNote: Partial<CombinedNote>) =>
  noteService.createNote(getAuthenticatedUser, newNote);

export const updateNote = async (
  noteId: string,
  content: string,
  wordCountGoal: number = 0,
  wordCountGoalType: string = "",
  opts?: UpdateNoteOpts,
): Promise<UpdateNoteResult> =>
  noteService.updateNote(getAuthenticatedUser, noteId, content, wordCountGoal, wordCountGoalType, opts);

export const updateNoteTitle = async (noteId: string, title: string) =>
  noteService.updateNoteTitle(getAuthenticatedUser, noteId, title);

export const getNoteById = async (noteId: string) => noteService.getNoteById(getAuthenticatedUser, noteId);

export const getNotesByUserId = async () => noteService.getNotesByUserId(getAuthenticatedUser);

export const updateNotePinStatus = async (noteId: string, isPinned: boolean) =>
  noteService.updateNotePinStatus(getAuthenticatedUser, noteId, isPinned);

export const updateNotePrivacyStatus = async (noteId: string, isPrivate: boolean) =>
  noteService.updateNotePrivacyStatus(getAuthenticatedUser, noteId, isPrivate);

export const updateNoteCollapsedStatus = async (noteId: string, isCollapsed: boolean) =>
  noteService.updateNoteCollapsedStatus(getAuthenticatedUser, noteId, isCollapsed);

export const updateSupabaseNoteOrder = async (noteId: string, newOrder: number) =>
  noteService.updateSupabaseNoteOrder(getAuthenticatedUser, noteId, newOrder);

export const deleteNote = async (noteId: string) => noteService.deleteNote(getAuthenticatedUser, noteId);

export const restoreNote = async (noteId: string) => noteService.restoreNote(getAuthenticatedUser, noteId);

export const permanentlyDeleteNote = async (noteId: string) =>
  noteService.permanentlyDeleteNote(getAuthenticatedUser, noteId);

export const getTrashedNotes = async () => noteService.getTrashedNotes(getAuthenticatedUser);

/**
 * Trash retention context for the current viewer. Guests aren't authenticated
 * (their notes live in Redis and are hard-deleted), so they get
 * `authenticated: false` and the Trash view nudges them to sign up.
 */
export const getTrashState = async () => {
  const supabase = await createClient();
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user?.id) {
    return { authenticated: false as const };
  }

  const { data } = await supabase
    .from("subscriptions")
    .select("tier, status, plan_source, comp_until, trash_retention_days, current_period_end")
    .eq("user_id", authData.user.id)
    .maybeSingle();

  const sub = data as
    | {
        tier?: string;
        status?: string;
        plan_source?: string | null;
        comp_until?: string | null;
        trash_retention_days?: number;
        current_period_end?: string | null;
      }
    | null;
  const tier: SubscriptionTier = resolvePlanTier(sub);
  const isScribe = tier === "scribe";
  const scribePref = isScribeRetentionDays(sub?.trash_retention_days)
    ? sub!.trash_retention_days!
    : DEFAULT_SCRIBE_RETENTION_DAYS;

  // Downgrade grace: a lapsed Scribe keeps the (now 30-day) Draft window
  // measured from when paid access ended (current_period_end), not from each
  // note's deletion. So notes trashed under a longer Scribe window get at least
  // 30 more days from the downgrade date instead of being purged early. Null for
  // active Scribe and for anyone who never subscribed.
  const graceAnchor = !isScribe && sub?.current_period_end
    ? sub.current_period_end
    : null;

  return {
    authenticated: true as const,
    tier,
    retentionDays: resolveRetentionDays(tier, scribePref),
    scribeRetentionPref: scribePref,
    graceAnchor,
  };
};

/**
 * Set the Scribe-only Trash retention preference (60 or 90 days). Written with
 * the service-role client (subscriptions rows are otherwise webhook-managed),
 * but only after authenticating the user and confirming they're on Scribe.
 */
export const setScribeRetentionDays = async (days: number) => {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    if (!isScribeRetentionDays(days)) {
      return { success: false, error: "Retention must be 60 or 90 days" };
    }

    const { data: sub } = await supabase
      .from("subscriptions")
      .select("tier, status")
      .eq("user_id", userId)
      .maybeSingle();
    const s = sub as { tier?: string; status?: string } | null;
    const isScribe =
      (s?.status === "active" || s?.status === "trialing") &&
      s?.tier === "scribe";
    if (!isScribe) {
      return { success: false, error: "Retention length is a Scribe feature" };
    }

    const admin = createServiceRoleClient();
    const { error } = await admin
      .from("subscriptions")
      .update({ trash_retention_days: days })
      .eq("user_id", userId);
    if (error) throw error;

    return { success: true };
  } catch (error) {
    console.error("Failed to set retention:", error);
    return { success: false, error: String(error) };
  }
};

export const getNoteMetadataByUserId = async () => {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    const { data, error } = await supabase
      .from("notes")
      .select("id, title, author, is_pinned, is_private, is_collapsed, order, goal, goal_type, notebook_id, created_at, updated_at")
      .eq("author", userId)
      .order("is_pinned", { ascending: false })
      .order("order", { ascending: true })
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Supabase metadata query error:", error);
      throw error;
    }

    const notes = data.map((row: any) => supabaseToCombi({ ...row, content: "" }));
    return { success: true, notes };
  } catch (error) {
    console.error("Failed to get note metadata:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to retrieve note metadata: ${errorMessage}`,
    };
  }
};

export const getNoteContentsByUserId = async () => {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    const { data, error } = await supabase
      .from("notes")
      .select("id, content")
      .eq("author", userId);

    if (error) {
      console.error("Supabase contents query error:", error);
      throw error;
    }

    return { success: true, contents: data as { id: string; content: string }[] };
  } catch (error) {
    console.error("Failed to get note contents:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to retrieve note contents: ${errorMessage}`,
    };
  }
};

export const batchUpdateNoteOrders = async (
  updates: { id: string; order: number }[],
) => {
  try {
    const { supabase, userId } = await getAuthenticatedUser();

    const updatePromises = updates.map(({ id, order }) =>
      supabase
        .from("notes")
        .update({
          order,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("author", userId),
    );

    const results = await Promise.allSettled(updatePromises);

    const failures = results.filter((result) => result.status === "rejected");

    if (failures.length > 0) {
      console.error("Some order updates failed:", failures);
      return {
        success: false,
        error: `${failures.length} order updates failed`,
      };
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to batch update orders:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to update orders: ${errorMessage}`,
    };
  }
};
