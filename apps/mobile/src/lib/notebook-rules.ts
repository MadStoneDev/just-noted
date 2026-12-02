// Pure rules behind the notebook and tag screens (no React Native imports):
// the plan cap line, where a notebook may go (the web's 2-level nesting), the
// notebooks grid's levels, and the tag filter.
import {
  buildNotebookTree,
  countNotesByNotebook,
  formatDate,
  formatShare,
  formatWhen,
  isPrivateNotebook,
  TAG_COLORS,
  WEEKDAY_NAMES,
  type NotebookStats,
  type CombinedNote,
  type Notebook,
  type Tag,
} from "@justnoted/core";

/** The parts of the plan the cap line needs (api-client's PlanInfo). */
export interface PlanCap {
  limits: { maxNotebooks: number };
}

/** "3 of 10 notebooks" on a capped plan (Draft); null when unlimited or unknown. */
export function notebookCapLabel(plan: PlanCap | null, count: number): string | null {
  if (!plan || plan.limits.maxNotebooks < 0) return null;
  return `${count} of ${plan.limits.maxNotebooks} notebooks`;
}

export function atNotebookCap(plan: PlanCap | null, count: number): boolean {
  return !!plan && plan.limits.maxNotebooks >= 0 && count >= plan.limits.maxNotebooks;
}

/** A top-level notebook: no parent, or a parent that no longer exists (shown at the top, as in the tree). */
export function isTopLevel(nb: Notebook, notebooks: readonly Notebook[]): boolean {
  return !nb.parentId || !notebooks.some((p) => p.id === nb.parentId);
}

/**
 * Notebooks a new notebook can go under: top-level ones only (notebooks nest
 * at most two deep). Private ones only while private notebooks are shown.
 */
export function parentChoices(notebooks: readonly Notebook[], { showPrivate }: { showPrivate: boolean }): Notebook[] {
  return notebooks.filter((nb) => isTopLevel(nb, notebooks) && (showPrivate || !isPrivateNotebook(nb)));
}

export interface NestOptions {
  /** Notebooks it can be moved under. */
  targets: Notebook[];
  /** Why there are none (or why some aren't listed), to show under the list. */
  reason: string | null;
  /** It's a sub-notebook: "Move to top level" applies. */
  canMoveToTop: boolean;
}

/** "Move under…" for a notebook, by the web's rules (notebook-modal.tsx). */
export function nestOptions(nb: Notebook, notebooks: readonly Notebook[], { showPrivate }: { showPrivate: boolean }): NestOptions {
  const canMoveToTop = !isTopLevel(nb, notebooks);
  if (notebooks.some((c) => c.parentId === nb.id)) {
    return { targets: [], reason: "It has sub-notebooks, and notebooks nest only two deep: a notebook with sub-notebooks stays at the top level.", canMoveToTop };
  }
  const targets = parentChoices(notebooks, { showPrivate }).filter((p) => p.id !== nb.id && p.id !== nb.parentId);
  if (targets.length === 0) {
    return { targets, reason: "There's no other top-level notebook to move it under.", canMoveToTop };
  }
  return { targets, reason: "Only top-level notebooks are listed: notebooks nest only two deep.", canMoveToTop };
}

export interface GridNotebook {
  notebook: Notebook;
  /** Notes in it, with its visible sub-notebooks' notes for a top-level notebook. */
  count: number;
  /** Visible sub-notebooks. */
  subNotebooks: number;
}

export interface GridLevel {
  notebooks: GridNotebook[];
  notes: CombinedNote[];
}

/**
 * One level of the notebooks grid. Top level (`parentId` null): the top-level
 * notebooks, then (with `everything`) the loose notes. A notebook: its
 * sub-notebooks, then its own notes. `notes` keeps the given order (the
 * app's list order); Trash and notes only on this phone are left out.
 */
export function gridLevel(
  parentId: string | null,
  notebooks: readonly Notebook[],
  notes: readonly CombinedNote[],
  { showPrivate, everything }: { showPrivate: boolean; everything: boolean },
): GridLevel {
  const counts = countNotesByNotebook(notes);
  const tree = buildNotebookTree(notebooks, counts.byNotebook, { showPrivate });
  const account = notes.filter((n) => n.source === "supabase" && !n.deletedAt);
  if (parentId === null) {
    return {
      notebooks: tree.map((t) => ({ notebook: t.notebook, count: t.count, subNotebooks: t.sections.length })),
      notes: everything ? account.filter((n) => !n.notebookId) : [],
    };
  }
  const node = tree.find((t) => t.notebook.id === parentId);
  return {
    notebooks: (node?.sections ?? []).map((sct) => ({ notebook: sct.notebook, count: sct.count, subNotebooks: 0 })),
    notes: account.filter((n) => n.notebookId === parentId),
  };
}

/** Split into rows of `n` (the grid's columns). */
export function chunk<T>(items: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
  return out;
}

/** The tag filter without tags that no longer exist. */
export function pruneTagFilter(ids: readonly string[], tags: readonly Tag[]): string[] {
  const known = new Set(tags.map((t) => t.id));
  return ids.filter((id) => known.has(id));
}

/** A note's tags, in the account's tag order. */
export function tagsOfNote(noteId: string, noteTags: Record<string, string[]>, tags: readonly Tag[]): Tag[] {
  const ids = new Set(noteTags[noteId] ?? []);
  return tags.filter((t) => ids.has(t.id));
}

/** A colour for a new tag: the first one not used yet, else round the palette. */
export function nextTagColour(tags: readonly Tag[]): string {
  const used = new Set(tags.map((t) => t.color.toLowerCase()));
  return TAG_COLORS.find((c) => !used.has(c)) ?? TAG_COLORS[tags.length % TAG_COLORS.length];
}

/** A tag colour with alpha, for chip backgrounds ("#ef4444" → "#ef444426"). Other formats unchanged. */
export function tint(hex: string, alpha: string): string {
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex + alpha : hex;
}

/** A failed tag change: a network failure says it needs a connection; other errors (a duplicate name) as they are. */
export function tagErrorText(error: string): string {
  return /network|fetch|timed? ?out|offline|connection/i.test(error) ? `Changing tags needs a connection. (${error})` : error;
}

/**
 * The Move to notebook list: the notebook tree, private notebooks only while
 * shown, except the note's current notebook (and its parent) always show.
 */
export function moveTree(notebooks: readonly Notebook[], { showPrivate, current }: { showPrivate: boolean; current: string | null }) {
  const all = buildNotebookTree(notebooks, {}, { showPrivate: true });
  if (showPrivate) return all;
  const keep = (id: string, priv: boolean) => !priv || id === current;
  return all
    .filter((n) => keep(n.notebook.id, isPrivateNotebook(n.notebook)) || n.sections.some((c) => c.notebook.id === current))
    .map((n) => ({
      ...n,
      sections: n.sections.filter((c) => keep(c.notebook.id, isPrivateNotebook(c.notebook) || isPrivateNotebook(n.notebook))),
    }));
}

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** The stats sheet's rows, label and value, in order. */
export function notebookStatsRows(st: NotebookStats, now: number, { topLevel = false }: { topLevel?: boolean } = {}): { label: string; value: string }[] {
  return [
    { label: "Words", value: st.words.toLocaleString("en") },
    { label: "Notes", value: String(st.notes) },
    topLevel ? { label: "Notebooks", value: String(st.subNotebooks) } : { label: "Sub-notebooks", value: String(st.subNotebooks) },
    ...(topLevel ? [] : [{ label: "Share of all notes", value: formatShare(st.share) }]),
    { label: "Most active day", value: st.mostActiveWeekday === null ? "—" : WEEKDAY_NAMES[st.mostActiveWeekday] },
    { label: "Current streak", value: days(st.currentStreak) },
    { label: "Longest streak", value: days(st.longestStreak) },
    { label: "Last edited", value: st.lastEdited === null ? "—" : formatWhen(st.lastEdited, { time: true, now }) },
    { label: topLevel ? "First note" : "Created", value: formatDate(st.created) },
  ];
}
