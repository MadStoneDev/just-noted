import {
  notebookRowToNotebook,
  supabaseToCombi,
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
    const [notesRes, notebooksRes] = await Promise.all([
      supabase
        .from("notes")
        .select("*")
        .eq("author", userId)
        .is("deleted_at", null)
        .order("is_pinned", { ascending: false })
        .order("order", { ascending: true })
        .order("created_at", { ascending: false }),
      supabase.from("notebooks").select("*").eq("owner", userId),
    ]);
    if (notesRes.error || notebooksRes.error) return null;
    return {
      notes: notesRes.data.map(supabaseToCombi),
      notebooks: (notebooksRes.data as unknown as NotebookRow[]).map(notebookRowToNotebook),
    };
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
