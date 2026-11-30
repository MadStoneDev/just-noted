// Signed-in note writes, shared by the server actions (cookie session,
// src/app/actions/supabaseActions.ts) and the mobile API (bearer token,
// src/app/api/v1/notes). One copy of the write logic: the CAS save, the
// background write with its conflicted copy, the Yjs doc merge, the collab-doc
// upkeep and the shrink snapshot all run the same way for both clients
// (docs/mobile/PLAN.md §3).
//
// Each function takes `auth`, which resolves the caller's Supabase client and
// user id (or throws "User not authenticated"); it is called where the server
// action used to read the cookie session, so every result and error message is
// the same as before the move.
//
// Not a "use server" file: these must never be callable from the browser
// directly with an arbitrary `auth`.

import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/utils/supabase/server";
import {
  CombinedNote,
  combiToSupabase,
  supabaseToCombi,
} from "@/types/combined-notes";
import { validateGoalType, validateNoteTitle } from "@/utils/validation";
import { sameNoteContent } from "@/utils/notes-utils";
import { wouldBlankNonEmpty } from "@/lib/collab-guard";
import { snapshotBody, snapshotIfMajorShrink } from "@/lib/note-snapshot";
import { afterOwnerContentSave, hasCollabDoc } from "@/lib/collab-lifecycle";
import { saveCollabState } from "@/lib/collab-access";
import { LEGACY_VERSIONLESS_WRITES } from "@/constants/app";
import {
  decideBackgroundWrite,
  conflictCopyTitle,
  isValidConflictCopy,
  isBackgroundBase,
  type BackgroundBase,
  type ConflictCopySpec,
} from "@/utils/background-conflict";

export interface NoteDb {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>;
  userId: string;
}
export type NoteAuth = () => Promise<NoteDb>;

export const createNote = async (auth: NoteAuth, newNote: Partial<CombinedNote>) => {
  try {
    const { supabase, userId } = await auth();

    const supabaseNote = combiToSupabase({
      ...newNote,
      author: userId,
      goal_type: validateGoalType(newNote.goal_type),
    } as CombinedNote);

    const { data, error } = await supabase
      .from("notes")
      .insert(supabaseNote)
      .select()
      .single();

    if (error) {
      console.error("Failed to create note");
      return {
        success: false,
        error: "Failed to save note to database",
      };
    }

    return {
      success: true,
      note: supabaseToCombi(data),
    };
  } catch (error) {
    console.error("Exception creating note");
    return {
      success: false,
      error: "Failed to add note",
    };
  }
};

// ─── Phase 2: optimistic-concurrency helpers (non-exported) ────────────────

export type UpdateNoteResult = {
  success: boolean;
  version?: number;
  conflict?: boolean;
  current?: CombinedNote | null;
  /** Background write: the server note was kept and this copy was made. */
  conflicted?: boolean;
  /** Background write on a collaborative note: merged into its Yjs doc. */
  merged?: boolean;
  copyId?: string;
  error?: string;
};

// Snapshot the current server content to history BEFORE we overwrite it, so a
// legacy/version-less write never silently discards prior content. reason is
// preserved so the 50-entry prune only ever evicts routine autosaves.
async function snapshotCurrentContent(
  supabase: any,
  noteId: string,
  reason: "legacy" | "delete" | "conflict",
) {
  await snapshotBody(supabase, noteId, reason);
}

// Read the current version, then apply `fields` + version+1 conditional on that
// version (atomic per row), retrying if another writer raced. For writes that
// must always land (projection, legacy, delete/restore) rather than reject.
async function applyWithVersionBump(
  supabase: any,
  noteId: string,
  userId: string,
  fields: Record<string, unknown>,
): Promise<{ success: boolean; version?: number; error?: string }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: cur, error: readErr } = await supabase
      .from("notes")
      .select("version")
      .eq("id", noteId)
      .eq("author", userId)
      .maybeSingle();
    if (readErr) return { success: false, error: String(readErr.message || readErr) };
    if (!cur) return { success: false, error: "not_found" };
    const base = (cur as any).version ?? 1;
    const { data, error } = await supabase
      .from("notes")
      .update({ ...fields, version: base + 1, updated_at: new Date().toISOString() })
      .eq("id", noteId)
      .eq("author", userId)
      .eq("version", base)
      .select("version")
      .maybeSingle();
    if (error) return { success: false, error: String(error.message || error) };
    if (data) return { success: true, version: (data as any).version };
    // raced — re-read and retry
  }
  return { success: false, error: "retry_exhausted" };
}

// A projection write may skip CAS only when the note genuinely has a Yjs doc.
// note_ydoc is service-role only (RLS on, no policies), so the signed-in
// client always saw "no doc" here and every projection fell back to CAS —
// colliding with the collaborators' saves. The caller's own write is still
// author-scoped; this only reads whether the doc exists.
async function noteHasYdoc(_supabase: any, noteId: string): Promise<boolean> {
  return hasCollabDoc(createServiceRoleClient(), noteId);
}

// Background (unattended) CAS write — see utils/background-conflict.ts. The
// server note is never overwritten past `baseVersion`: on a conflict the
// incoming text is inserted as a "(conflicted copy)" note with the caller's
// fixed copy id, so a retried / duplicated write makes at most one copy.
// `base` is the version the text was edited from, or (queue entries from older
// builds) the time it was queued — see decideBackgroundWrite.
async function backgroundCasWrite(
  supabase: any,
  userId: string,
  noteId: string,
  fields: { content: string; content_format: string; goal: number; goal_type: string },
  base: BackgroundBase,
  copy: ConflictCopySpec,
): Promise<UpdateNoteResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: cur, error: readErr } = await supabase
      .from("notes")
      .select("*")
      .eq("id", noteId)
      .eq("author", userId)
      .maybeSingle();
    if (readErr) return { success: false, error: String(readErr.message || readErr) };
    if (!cur) return { success: false, error: "not_found" };
    const curVersion = (cur as any).version ?? 1;

    const decision = decideBackgroundWrite({
      base,
      serverVersion: curVersion,
      serverContent: (cur as any).content,
      serverDeleted: !!(cur as any).deleted_at,
      serverUpdatedAt: (cur as any).updated_at,
      content: fields.content,
    });

    if (decision === "noop") return { success: true, version: curVersion };

    if (decision === "apply") {
      await snapshotIfMajorShrink(supabase, noteId, (cur as any).content, fields.content);
      const { data, error } = await supabase
        .from("notes")
        .update({ ...fields, version: curVersion + 1, updated_at: new Date().toISOString() })
        .eq("id", noteId)
        .eq("author", userId)
        .eq("version", curVersion)
        .select("version")
        .maybeSingle();
      if (error) return { success: false, error: String(error.message || error) };
      if (data) return { success: true, version: (data as any).version };
      continue; // raced — re-read; it is now a copy or a no-op
    }

    const now = new Date().toISOString();
    const { error: insErr } = await supabase.from("notes").insert({
      id: copy.id,
      author: userId,
      title: conflictCopyTitle((cur as any).title, copy.stamp),
      content: fields.content,
      content_format: fields.content_format,
      goal: fields.goal,
      goal_type: fields.goal_type,
      is_pinned: false,
      is_private: (cur as any).is_private ?? true,
      is_collapsed: false,
      order: (cur as any).order ?? 0,
      notebook_id: (cur as any).notebook_id ?? null,
      version: 1,
      created_at: now,
      updated_at: now,
    });
    // 23505 = this copy already exists (the keepalive save made it, or an
    // earlier replay did and its response was lost). Same text — done.
    if (insErr && (insErr as any).code !== "23505") {
      return { success: false, error: String(insErr.message || insErr) };
    }
    return { success: true, version: curVersion, conflicted: true, copyId: copy.id };
  }
  return { success: false, error: "retry_exhausted" };
}

// Background write on a collaborative note, carrying the client's Yjs doc
// state: the state is MERGED into the stored doc (a CRDT merge, see
// lib/collab-merge.ts), so a collaborator's save in between is no conflict —
// both edits are in the doc, and no "(conflicted copy)" is made. The note's
// content follows the doc: if the server is still at the write's base the
// text is applied (it is the doc's projection), otherwise the server's newer
// content is kept and the next editor to open the note re-projects the merged
// doc into it (milkdown-editor, bind). Returns null when the merge can't be
// made (no doc, no access): the caller falls back to the CAS write.
async function backgroundCollabWrite(
  supabase: any,
  userId: string,
  noteId: string,
  fields: { content: string; content_format: string; goal: number; goal_type: string },
  base: BackgroundBase,
  collabState: string,
): Promise<UpdateNoteResult | null> {
  if (!(await noteHasYdoc(supabase, noteId))) return null;
  const merged = await saveCollabState({ noteId, state: collabState }, { userId });
  if (!merged.ok) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: cur, error: readErr } = await supabase
      .from("notes")
      .select("content, version, deleted_at, updated_at")
      .eq("id", noteId)
      .eq("author", userId)
      .maybeSingle();
    if (readErr) return { success: false, error: String(readErr.message || readErr) };
    if (!cur) return { success: false, error: "not_found" };
    const curVersion = (cur as any).version ?? 1;
    const decision = decideBackgroundWrite({
      base,
      serverVersion: curVersion,
      serverContent: (cur as any).content,
      serverDeleted: !!(cur as any).deleted_at,
      serverUpdatedAt: (cur as any).updated_at,
      content: fields.content,
    });
    if (decision !== "apply" || wouldBlankNonEmpty(fields.content, (cur as any).content)) {
      // In the doc; the content is someone else's newer projection (or the
      // same text already).
      await afterOwnerContentSave(noteId, true);
      return { success: true, version: curVersion, merged: true };
    }
    await snapshotIfMajorShrink(supabase, noteId, (cur as any).content, fields.content);
    const { data, error } = await supabase
      .from("notes")
      .update({ ...fields, version: curVersion + 1, updated_at: new Date().toISOString() })
      .eq("id", noteId)
      .eq("author", userId)
      .eq("version", curVersion)
      .select("version")
      .maybeSingle();
    if (error) return { success: false, error: String(error.message || error) };
    if (data) {
      await afterOwnerContentSave(noteId, true);
      return { success: true, version: (data as any).version, merged: true };
    }
    // raced — re-read
  }
  // The doc has the text; the content catches up on the next open.
  await afterOwnerContentSave(noteId, true);
  return { success: true, merged: true };
}

// A base64 Yjs state from the client (bounded: a note's doc, not a payload).
const COLLAB_STATE_MAX = 4_000_000;
function isCollabState(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= COLLAB_STATE_MAX && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
}

export const updateNote = async (
  auth: NoteAuth,
  noteId: string,
  content: string,
  wordCountGoal: number = 0,
  wordCountGoalType: string = "",
  opts?: {
    baseVersion?: number;
    projection?: boolean;
    allowLegacy?: boolean;
    /**
     * Background write (queue replay / tab-close save): on a conflict keep the
     * server note and save this text as the given conflicted copy instead.
     * Requires baseVersion, or `queuedAt` for a queue entry from an older
     * build that has no base version.
     */
    conflictCopy?: ConflictCopySpec;
    queuedAt?: number;
    /**
     * Background write from an editor bound to the note's Yjs doc: the doc's
     * full state (base64). Merged into the stored doc instead of the version
     * check, so a collaborator's save in between makes no conflicted copy.
     */
    collabState?: string;
  },
): Promise<UpdateNoteResult> => {
  try {
    const { supabase, userId } = await auth();

    if (opts?.conflictCopy !== undefined) {
      const base: unknown =
        opts.baseVersion !== undefined ? { version: opts.baseVersion } : { queuedAt: opts.queuedAt };
      if (!isValidConflictCopy(opts.conflictCopy) || !isBackgroundBase(base)) {
        return { success: false, error: "Invalid data" };
      }
      const bgFields = {
        content,
        content_format: "markdown",
        goal: wordCountGoal || 0,
        goal_type: validateGoalType(wordCountGoalType),
      };
      if (isCollabState(opts.collabState)) {
        const merged = await backgroundCollabWrite(supabase, userId, noteId, bgFields, base, opts.collabState);
        if (merged) return merged;
      }
      const bg = await backgroundCasWrite(supabase, userId, noteId, bgFields, base, opts.conflictCopy);
      // Applied as the note's text (not a copy): the Yjs doc, if any, follows.
      if (bg.success && !bg.conflicted) await afterOwnerContentSave(noteId, false);
      return bg;
    }

    const fields = {
      content,
      // The editor always emits Markdown; stamp it so legacy "html" flags don't
      // go stale and render Markdown as raw text in shared views.
      content_format: "markdown",
      goal: wordCountGoal || 0,
      goal_type: validateGoalType(wordCountGoalType),
    };

    // No-op safety net: if nothing actually changed — same body (ignoring only
    // line endings / trailing whitespace) and same goal — skip the write
    // entirely. No version bump, no updated_at change, no snapshot. This keeps a
    // mere note-open (whose editor re-serialisation can differ byte-for-byte)
    // from registering as an edit even if a client slips past the editor-side
    // baseline guard. Conservative by design: a false "changed" just does a
    // harmless extra save, a false "unchanged" would drop a real edit.
    {
      const { data: cur } = await supabase
        .from("notes")
        .select("content, version, goal, goal_type")
        .eq("id", noteId)
        .eq("author", userId)
        .maybeSingle();

      // Collab blank-guard: a projection of the shared Yjs doc must never blank a
      // note that still has content (e.g. the editor autosaving before the doc
      // has seeded). Keep the note as-is and report success. Mirrors the
      // shared-note save path (wouldBlankNonEmpty).
      if (opts?.projection && wouldBlankNonEmpty(content, (cur as any)?.content)) {
        return { success: true, version: (cur as any)?.version };
      }

      if (
        cur &&
        sameNoteContent((cur as any).content, content) &&
        ((cur as any).goal ?? 0) === fields.goal &&
        ((cur as any).goal_type ?? "") === fields.goal_type
      ) {
        return { success: true, version: (cur as any).version };
      }

      // Safety net: a save that removes most of the note (>50% shorter and
      // >200 characters gone) first puts the current body in Version history,
      // whichever write path below lands it (lib/content-shrink.ts).
      if (cur) await snapshotIfMajorShrink(supabase, noteId, (cur as any).content, content);
    }

    // Projection (Yjs-merged content) — bypass CAS ONLY when the note actually
    // has a collab doc. A client flag alone must never bypass conflict
    // protection on a private note (server-verified per audit condition #1).
    if (opts?.projection && (await noteHasYdoc(supabase, noteId))) {
      const r = await applyWithVersionBump(supabase, noteId, userId, fields);
      if (r.success) await afterOwnerContentSave(noteId, true);
      return r;
    }

    // CAS: the client sent the base version it edited from.
    if (typeof opts?.baseVersion === "number") {
      const base = opts.baseVersion;
      const { data, error } = await supabase
        .from("notes")
        .update({ ...fields, version: base + 1, updated_at: new Date().toISOString() })
        .eq("id", noteId)
        .eq("author", userId)
        .eq("version", base)
        .select("version")
        .maybeSingle();
      if (error) throw error;
      if (data) {
        // A plain save: on a note no longer shared for editing, its Yjs doc
        // is now stale and goes (lib/collab-lifecycle.ts).
        await afterOwnerContentSave(noteId, false);
        return { success: true, version: (data as any).version };
      }
      // Stale — hand back the current server note so the client resolves it.
      const { data: cur } = await supabase
        .from("notes")
        .select("*")
        .eq("id", noteId)
        .eq("author", userId)
        .maybeSingle();
      return { success: false, conflict: true, current: cur ? supabaseToCombi(cur as any) : null };
    }

    // Version-less write: an old client, or a pre-upgrade offline-queue op.
    if (LEGACY_VERSIONLESS_WRITES || opts?.allowLegacy) {
      console.warn(`[versionless-write] note=${noteId}`); // counted via logs
      await snapshotCurrentContent(supabase, noteId, "legacy");
      const r = await applyWithVersionBump(supabase, noteId, userId, fields);
      if (r.success) await afterOwnerContentSave(noteId, false);
      return r;
    }

    return { success: false, error: "version_required" };
  } catch (error) {
    console.error("Failed to update note:", error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
};

export const updateNoteTitle = async (auth: NoteAuth, noteId: string, title: string) => {
  try {
    if (!validateNoteTitle(title)) {
      return {
        success: false,
        error: "Invalid title: Title cannot be empty",
      };
    }

    const { supabase, userId } = await auth();

    const { error } = await supabase
      .from("notes")
      .update({
        title: title.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", noteId)
      .eq("author", userId);

    if (error) throw error;

    return { success: true };
  } catch (error) {
    console.error("Failed to update note title:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to update note title: ${errorMessage}`,
    };
  }
};

export const getNoteById = async (auth: NoteAuth, noteId: string) => {
  try {
    const { supabase, userId } = await auth();

    const { data, error } = await supabase
      .from("notes")
      .select("*")
      .eq("id", noteId)
      .eq("author", userId)
      .is("deleted_at", null)
      .single();

    if (error) {
      console.error("Supabase query error:", error);
      throw error;
    }

    return { success: true, note: supabaseToCombi(data) };
  } catch (error) {
    console.error("Failed to get note:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to retrieve note: ${errorMessage}`,
    };
  }
};

export const getNotesByUserId = async (auth: NoteAuth) => {
  try {
    const { supabase, userId } = await auth();

    const { data, error } = await supabase
      .from("notes")
      .select("*")
      .eq("author", userId)
      .is("deleted_at", null)
      .order("is_pinned", { ascending: false })
      .order("order", { ascending: true })
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Supabase query error:", error);
      throw error;
    }

    const notes = data.map(supabaseToCombi);

    return { success: true, notes };
  } catch (error) {
    console.error("Failed to get notes:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to retrieve notes: ${errorMessage}`,
    };
  }
};

export const updateNotePinStatus = async (
  auth: NoteAuth,
  noteId: string,
  isPinned: boolean,
) => {
  try {
    const { supabase, userId } = await auth();

    const { error } = await supabase
      .from("notes")
      .update({
        is_pinned: isPinned,
        updated_at: new Date().toISOString(),
      })
      .eq("id", noteId)
      .eq("author", userId);

    if (error) throw error;

    return { success: true };
  } catch (error) {
    console.error("Failed to update pin status:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to update pin status: ${errorMessage}`,
    };
  }
};

export const updateNotePrivacyStatus = async (
  auth: NoteAuth,
  noteId: string,
  isPrivate: boolean,
) => {
  try {
    const { supabase, userId } = await auth();

    const { error } = await supabase
      .from("notes")
      .update({
        is_private: isPrivate,
        updated_at: new Date().toISOString(),
      })
      .eq("id", noteId)
      .eq("author", userId);

    if (error) throw error;

    return { success: true };
  } catch (error) {
    console.error("Failed to update privacy status:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to update privacy status: ${errorMessage}`,
    };
  }
};

export const updateNoteCollapsedStatus = async (
  auth: NoteAuth,
  noteId: string,
  isCollapsed: boolean,
) => {
  try {
    const { supabase, userId } = await auth();

    const { error } = await supabase
      .from("notes")
      .update({
        is_collapsed: isCollapsed,
        updated_at: new Date().toISOString(),
      })
      .eq("id", noteId)
      .eq("author", userId);

    if (error) throw error;

    return { success: true };
  } catch (error) {
    console.error("Failed to update collapsed status:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to update collapsed status: ${errorMessage}`,
    };
  }
};

export const updateSupabaseNoteOrder = async (
  auth: NoteAuth,
  noteId: string,
  newOrder: number,
) => {
  try {
    const { supabase, userId } = await auth();

    const { error } = await supabase
      .from("notes")
      .update({
        order: newOrder,
        updated_at: new Date().toISOString(),
      })
      .eq("id", noteId)
      .eq("author", userId);

    if (error) throw error;

    return { success: true };
  } catch (error) {
    console.error("Failed to update order:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: `Failed to update order: ${errorMessage}`,
    };
  }
};

export const deleteNote = async (auth: NoteAuth, noteId: string) => {
  try {
    const { supabase, userId } = await auth();
    // Soft delete — set deleted_at, and bump the version so the change follows
    // the same optimistic-concurrency rules (content stays in the row + history).
    const res = await applyWithVersionBump(supabase, noteId, userId, {
      deleted_at: new Date().toISOString(),
    });
    if (!res.success) return { success: false, error: res.error };
    return { success: true };
  } catch (error) {
    console.error("Failed to delete note:", error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Failed to delete note: ${errorMessage}` };
  }
};

export const restoreNote = async (auth: NoteAuth, noteId: string) => {
  try {
    const { supabase, userId } = await auth();
    const res = await applyWithVersionBump(supabase, noteId, userId, { deleted_at: null });
    if (!res.success) return { success: false, error: res.error };
    return { success: true };
  } catch (error) {
    console.error("Failed to restore note:", error);
    return { success: false, error: String(error) };
  }
};

export const permanentlyDeleteNote = async (auth: NoteAuth, noteId: string) => {
  try {
    const { supabase, userId } = await auth();

    const { error } = await supabase
      .from("notes")
      .delete()
      .eq("id", noteId)
      .eq("author", userId);

    if (error) throw error;
    return { success: true };
  } catch (error) {
    console.error("Failed to permanently delete note:", error);
    return { success: false, error: String(error) };
  }
};

export const getTrashedNotes = async (auth: NoteAuth) => {
  try {
    const { supabase, userId } = await auth();

    const { data, error } = await supabase
      .from("notes")
      .select("*")
      .eq("author", userId)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false });

    if (error) throw error;
    return { success: true, notes: data || [] };
  } catch (error) {
    console.error("Failed to get trashed notes:", error);
    return { success: false, notes: [] };
  }
};

