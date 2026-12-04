import {
  notebookRowToNotebook,
  supabaseToCombi,
  tagRowToTag,
  type TagRow,
  type NoteFilterOpts,
  type NotebookRow,
} from "@justnoted/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ServerList } from "@/sync/engine";

// The web's default list: All Notes, every source, manual sort
// (notes-store.ts defaults; the web keeps a changed sort in localStorage).
export const DEFAULT_LIST: NoteFilterOpts = {
  searchQuery: "",
  filterSource: "all",
  filterPinned: "all",
  activeNotebookId: null,
  filterTagIds: [],
  sortBy: "manual",
};

/**
 * The signed-in user's live notes and notebooks, read straight from Supabase
 * under RLS with the same query as the web (getNotesByUserId). Writes go
 * through /api/v1 (PLAN.md §0). Null when the read fails (offline): the cache
 * stays as it is. Sorting happens where the list is shown (core's listNotes,
 * the web's pipeline: raw rows can have order 0, which the manual sort would
 * otherwise rank above pinned notes).
 */
export async function fetchAccountList(supabase: SupabaseClient, userId: string): Promise<ServerList | null> {
  try {
    const [notesRes, notebooksRes, tagsRes, noteTagsRes, sharedTagsRes] = await Promise.all([
      supabase
        .from("notes")
        .select("*")
        .eq("author", userId)
        .is("deleted_at", null)
        .order("is_pinned", { ascending: false })
        .order("order", { ascending: true })
        .order("created_at", { ascending: false }),
      supabase.from("notebooks").select("*").eq("owner", userId),
      supabase.from("tags").select("*").eq("owner", userId).order("name", { ascending: true }),
      supabase.from("note_tags").select("note_id, tag_id"),
      // My own tags on notes shared with me (they reuse the tags table): kept
      // out of the Notes view's tag list.
      supabase.from("shared_note_tags").select("tag_id").eq("user_id", userId),
    ]);
    if (notesRes.error || notebooksRes.error) return null;
    const out: ServerList = {
      notes: notesRes.data.map(supabaseToCombi),
      notebooks: (notebooksRes.data as unknown as NotebookRow[]).map(notebookRowToNotebook),
    };
    // Tags are extra: a failure there keeps the cached tags, never the notes.
    if (!tagsRes.error && !noteTagsRes.error) {
      out.tags = (tagsRes.data as unknown as TagRow[]).map(tagRowToTag);
      out.noteTags = groupNoteTags(noteTagsRes.data as { note_id: string; tag_id: string }[]);
      out.sharedTagIds = sharedTagsRes.error ? [] : [...new Set((sharedTagsRes.data as { tag_id: string }[]).map((r) => r.tag_id))];
    }
    return out;
  } catch {
    return null;
  }
}

/** The longest notebook name the database takes (notebooks_name_len_chk). */
export const NOTEBOOK_NAME_MAX = 80;

/**
 * Create a notebook in the signed-in account, last in the list. A direct
 * insert under RLS ("Users can create own notebooks"): a notebook is a plain
 * row with no server-side logic, the kind of write PLAN.md §0 lets the app
 * make directly. Needs a connection.
 */
export async function createAccountNotebook(
  supabase: SupabaseClient,
  userId: string,
  name: string,
  order: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "A notebook needs a name." };
  if (trimmed.length > NOTEBOOK_NAME_MAX) return { ok: false, error: `Notebook names can be up to ${NOTEBOOK_NAME_MAX} characters.` };
  try {
    const { error } = await supabase
      .from("notebooks")
      .insert({ owner: userId, name: trimmed, display_order: order, sort_index: order });
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** note_tags rows → { noteId: [tagId…] }. */
export function groupNoteTags(rows: { note_id: string; tag_id: string }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.note_id] ??= []).push(r.tag_id);
  return out;
}

// ── Tags: plain rows under RLS (no server-side logic beyond these checks,
// the same as src/app/actions/tagActions.ts). Need a connection.

export const TAG_NAME_MAX = 50;
export const DEFAULT_TAG_COLOUR = "#6366f1";

type Res = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): Res => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

export function validateTagName(name: string): string | null {
  const n = name.trim();
  return !n || n.length > TAG_NAME_MAX ? `Tag names are 1–${TAG_NAME_MAX} characters.` : null;
}

function tagError(error: { code?: string; message: string }): Res {
  return { ok: false, error: error.code === "23505" ? "A tag with this name already exists" : error.message };
}

export async function createTag(supabase: SupabaseClient, userId: string, name: string, color = DEFAULT_TAG_COLOUR): Promise<Res & { id?: string }> {
  const bad = validateTagName(name);
  if (bad) return { ok: false, error: bad };
  try {
    const { data, error } = await supabase.from("tags").insert({ owner: userId, name: name.trim(), color }).select("id").single();
    if (error) return tagError(error);
    return { ok: true, id: (data as { id: string }).id };
  } catch (e) {
    return fail(e);
  }
}

export async function updateTag(supabase: SupabaseClient, userId: string, id: string, patch: { name?: string; color?: string }): Promise<Res> {
  const update: Record<string, string> = {};
  if (patch.name !== undefined) {
    const bad = validateTagName(patch.name);
    if (bad) return { ok: false, error: bad };
    update.name = patch.name.trim();
  }
  if (patch.color !== undefined) update.color = patch.color;
  try {
    const { error } = await supabase.from("tags").update(update).eq("id", id).eq("owner", userId);
    return error ? tagError(error) : { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteTag(supabase: SupabaseClient, userId: string, id: string): Promise<Res> {
  try {
    const { error } = await supabase.from("tags").delete().eq("id", id).eq("owner", userId);
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Tag (or untag) several notes in one request each way. */
export async function setNotesTag(supabase: SupabaseClient, noteIds: string[], tagId: string, on: boolean): Promise<Res> {
  if (!noteIds.length) return { ok: true };
  try {
    const { error } = on
      ? await supabase.from("note_tags").upsert(
          noteIds.map((note_id) => ({ note_id, tag_id: tagId })),
          { onConflict: "note_id,tag_id", ignoreDuplicates: true },
        )
      : await supabase.from("note_tags").delete().in("note_id", noteIds).eq("tag_id", tagId);
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function setNoteTag(supabase: SupabaseClient, noteId: string, tagId: string, on: boolean): Promise<Res> {
  try {
    const { error } = on
      ? await supabase.from("note_tags").upsert({ note_id: noteId, tag_id: tagId }, { onConflict: "note_id,tag_id", ignoreDuplicates: true })
      : await supabase.from("note_tags").delete().eq("note_id", noteId).eq("tag_id", tagId);
    return error ? { ok: false, error: error.message } : { ok: true };
  } catch (e) {
    return fail(e);
  }
}
