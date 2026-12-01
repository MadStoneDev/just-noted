// Which tags the Notes view offers as filters (sidebar Tags panel and the
// filter sheet), the same rule the app uses. Pure.
import { filterAndSortNotes } from "@justnoted/core/filter-notes";
import { myTags, tagChoices, type TagChoice } from "@justnoted/core/list-options";
import type { CombinedNote } from "@/types/combined-notes";
import type { Notebook } from "@/types/notebook";
import type { Tag } from "@/types/tag";

export interface NotesViewTagInput {
  tags: readonly Tag[];
  noteTagMap: Record<string, string[]>;
  /** The store's notes: all the account's own (shared notes aren't here). */
  notes: readonly CombinedNote[];
  notebooks: Notebook[];
  /** null = All Notes, "loose", or a notebook id. */
  activeNotebookId: string | null;
  /** shared_note_tags tag ids (one per row) — tags put on notes shared with me. */
  sharedTagIds: readonly string[];
  selected: readonly string[];
}

/**
 * Only MY tags (on my own notes, or not on any shared note), most used first.
 * Inside a notebook (or Loose) only the tags its notes use — scoped exactly as
 * the list is (sub-notebooks included) — plus any already chosen. A chosen tag
 * always stays listed so it can be turned off.
 */
export function notesViewTagChoices(input: NotesViewTagInput): TagChoice[] {
  const { tags, noteTagMap, notes, notebooks, activeNotebookId, sharedTagIds, selected } = input;
  const live = notes.filter((n) => !n.deletedAt);
  const mine = myTags(tags, noteTagMap, live.map((n) => n.id), sharedTagIds);
  const mineIds = new Set(mine.map((t) => t.id));
  const offered = [...mine, ...tags.filter((t) => !mineIds.has(t.id) && selected.includes(t.id))];
  const scope = filterAndSortNotes(live, notebooks, noteTagMap, {
    searchQuery: "",
    filterSource: "all",
    filterPinned: "all",
    activeNotebookId,
    filterTagIds: [],
    sortBy: "edited",
  });
  return tagChoices(offered, noteTagMap, scope.map((n) => n.id), {
    inNotebook: activeNotebookId !== null,
    selected,
  });
}
