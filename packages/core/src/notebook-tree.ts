// The Notebooks panel's tree, shared by the web sidebar and the app's drawer:
// All notes and Loose notes above a separator, then the top-level notebooks,
// each with its sections (one level: notebooks nest at most two deep) behind
// a chevron. Private notebooks can be hidden with a per-device toggle.

import type { CombinedNote } from "./combined-notes";
import type { Notebook } from "./notebook";

/** Private (new model) or hidden (legacy flag): both show the lock and both follow the toggle. */
export function isPrivateNotebook(nb: Pick<Notebook, "isPrivate" | "isHidden">): boolean {
  return !!(nb.isPrivate || nb.isHidden);
}

export interface NotebookTreeSection {
  notebook: Notebook;
  /** Notes filed directly in this section. */
  count: number;
}

export interface NotebookTreeNode {
  notebook: Notebook;
  /** Notes in the notebook and its visible sections. */
  count: number;
  sections: NotebookTreeSection[];
}

export interface NotebookCounts {
  /** Account notes filed per notebook id (not counting sections). */
  byNotebook: Record<string, number>;
  /** Account notes in no notebook. */
  loose: number;
}

/** The web's counting rule (notes-store recalculateNotebookCounts): account notes only, not in Trash. */
export function countNotesByNotebook(notes: readonly CombinedNote[]): NotebookCounts {
  const byNotebook: Record<string, number> = {};
  let loose = 0;
  for (const n of notes) {
    if (n.source !== "supabase" || n.deletedAt) continue;
    if (n.notebookId) byNotebook[n.notebookId] = (byNotebook[n.notebookId] ?? 0) + 1;
    else loose++;
  }
  return { byNotebook, loose };
}

/** The web's order (getNotebooks): display order, then newest first. */
function byOrder(a: Notebook, b: Notebook): number {
  return (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || (b.createdAt ?? 0) - (a.createdAt ?? 0);
}

/**
 * Top-level notebooks with their sections. With `showPrivate` off, private
 * notebooks are left out, and so is every section of a private notebook.
 * A section whose parent is missing is shown at the top level.
 */
export function buildNotebookTree(
  notebooks: readonly Notebook[],
  byNotebook: Record<string, number>,
  { showPrivate }: { showPrivate: boolean },
): NotebookTreeNode[] {
  const ids = new Set(notebooks.map((nb) => nb.id));
  const visible = (nb: Notebook) => showPrivate || !isPrivateNotebook(nb);
  const sorted = [...notebooks].sort(byOrder);
  const roots = sorted.filter((nb) => !nb.parentId || !ids.has(nb.parentId));
  return roots.filter(visible).map((nb) => {
    const sections = sorted
      .filter((c) => c.parentId === nb.id && visible(c))
      .map((c) => ({ notebook: c, count: byNotebook[c.id] ?? 0 }));
    return {
      notebook: nb,
      count: (byNotebook[nb.id] ?? 0) + sections.reduce((s, c) => s + c.count, 0),
      sections,
    };
  });
}

/** "1 note", "3 notes". */
export function notesCountLabel(n: number): string {
  return `${n} ${n === 1 ? "note" : "notes"}`;
}

/** Device-storage key for the show-private toggle (web localStorage, app SQLite meta). */
export const SHOW_PRIVATE_NOTEBOOKS_KEY = "jn_show_private_notebooks";

// The notebook's colour dot (03-notebooks.md §9, dark values), with the
// legacy flat-colour cover as a fallback. Null: use the accent colour.
const COLOUR_HEX: Record<string, string> = {
  violet: "#8B7BF0",
  "violet-light": "#A897F7",
  blue: "#3B82F6",
  indigo: "#6366F1",
  pink: "#EC4899",
  green: "#10B981",
};

export function notebookDotColour(nb: { colour?: string | null; coverType?: string; coverValue?: string }): string | null {
  if (nb.colour && COLOUR_HEX[nb.colour]) return COLOUR_HEX[nb.colour];
  if (nb.coverType === "color" && nb.coverValue && /^#[0-9a-f]{3,8}$/i.test(nb.coverValue)) return nb.coverValue;
  return null;
}
