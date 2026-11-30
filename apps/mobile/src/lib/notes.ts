import {
  listNotes,
  notebookRowToNotebook,
  supabaseToCombi,
  type CombinedNote,
  type NoteFilterOpts,
  type NotebookRow,
} from "@justnoted/core";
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

// Last loaded list, so opening a note doesn't refetch it. Replaced on every load.
const loaded = new Map<string, CombinedNote>();

/**
 * The signed-in user's notes, read straight from Supabase under RLS with the
 * same query as the web (getNotesByUserId), then ordered, filtered and sorted
 * with the web's own pipeline from packages/core (listNotes). Notebooks are read too, because the web's
 * All Notes view hides notes in hidden notebooks.
 */
export async function fetchNotes(userId: string): Promise<CombinedNote[]> {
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
  if (notesRes.error) throw notesRes.error;
  if (notebooksRes.error) throw notebooksRes.error;

  const notes = notesRes.data.map(supabaseToCombi);
  const notebooks = (notebooksRes.data as unknown as NotebookRow[]).map(notebookRowToNotebook);
  // listNotes, not filterAndSortNotes: raw rows can have order 0, which the
  // manual sort would rank above pinned notes (the web normalises first).
  const list = listNotes(notes, notebooks, {}, DEFAULT_LIST);

  loaded.clear();
  for (const n of list) loaded.set(n.id, n);
  return list;
}

export function loadedNote(id: string): CombinedNote | undefined {
  return loaded.get(id);
}

export async function fetchNote(id: string): Promise<CombinedNote | null> {
  const { data, error } = await supabase.from("notes").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? supabaseToCombi(data) : null;
}

/** Forget the cached list (on sign-out, so another account never sees it). */
export function clearLoadedNotes(): void {
  loaded.clear();
}
