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

// The web's notebook colours: the cover picker's solid colours, in its order
// (src/lib/notebook-covers.ts re-exports this list). Three rows of eight:
// vibrant, darker, neutrals. Choosing one sets cover_type "color" and
// cover_value to the hex, on the web and in the app.
export const NOTEBOOK_COVER_COLOURS: readonly { hex: string; name: string }[] = [
  { hex: "#ef4444", name: "Red" },
  { hex: "#f97316", name: "Orange" },
  { hex: "#eab308", name: "Yellow" },
  { hex: "#22c55e", name: "Green" },
  { hex: "#14b8a6", name: "Teal" },
  { hex: "#3b82f6", name: "Blue" },
  { hex: "#8b5cf6", name: "Violet" },
  { hex: "#ec4899", name: "Pink" },
  { hex: "#dc2626", name: "Dark red" },
  { hex: "#ea580c", name: "Dark orange" },
  { hex: "#ca8a04", name: "Dark yellow" },
  { hex: "#16a34a", name: "Dark green" },
  { hex: "#0d9488", name: "Dark teal" },
  { hex: "#2563eb", name: "Dark blue" },
  { hex: "#7c3aed", name: "Dark violet" },
  { hex: "#db2777", name: "Dark pink" },
  { hex: "#6b7280", name: "Grey" },
  { hex: "#4b5563", name: "Dark grey" },
  { hex: "#374151", name: "Darker grey" },
  { hex: "#1f2937", name: "Almost black" },
  { hex: "#78716c", name: "Stone" },
  { hex: "#57534e", name: "Warm grey" },
  { hex: "#44403c", name: "Brown grey" },
  { hex: "#292524", name: "Near black" },
];

const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i;

/** A colour the notebook editor can store as a flat cover (#rgb / #rrggbb / #rrggbbaa). */
export function isCoverHex(v: unknown): v is string {
  return typeof v === "string" && HEX.test(v);
}

// The notebook's colour dot (03-notebooks.md §9, dark values). A flat colour
// cover wins: it's what the web's notebook editor sets (and what its grid and
// notebook view show); the named colour (set once by the redesign backfill,
// never by the editor) is the fallback. Null: use the accent colour.
const COLOUR_HEX: Record<string, string> = {
  violet: "#8B7BF0",
  "violet-light": "#A897F7",
  blue: "#3B82F6",
  indigo: "#6366F1",
  pink: "#EC4899",
  green: "#10B981",
};

export function notebookDotColour(nb: { colour?: string | null; coverType?: string; coverValue?: string }): string | null {
  if (nb.coverType === "color" && isCoverHex(nb.coverValue)) return nb.coverValue;
  if (nb.colour && COLOUR_HEX[nb.colour]) return COLOUR_HEX[nb.colour];
  return null;
}
