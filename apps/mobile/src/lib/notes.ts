import {
  notebookRowToNotebook,
  supabaseToCombi,
  type NoteFilterOpts,
  type NotebookRow,
} from "@justnoted/core";
import type { ServerList } from "@/sync/engine";
import { supabase } from "./supabase";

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
export async function fetchAccountList(userId: string): Promise<ServerList | null> {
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
