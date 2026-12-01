// The notes list's sort and filter options, shared by the web's sidebar and
// the app's filter sheet so both offer the same names in the same order, and
// the tag rules both use. Pure, tested.
import type { CombinedNote } from "./combined-notes";
import { SORT_LABELS, type FilterPinned, type FilterSource, type SortBy } from "./filter-notes";
import type { Tag } from "./tag";

export const SORT_OPTIONS: { value: SortBy; label: string }[] = (["manual", "edited", "created", "title", "notebook"] as const).map((value) => ({
  value,
  label: SORT_LABELS[value],
}));
export const SOURCE_OPTIONS: { value: FilterSource; label: string }[] = [
  { value: "all", label: "All" },
  { value: "local", label: "Local" },
  { value: "cloud", label: "Cloud" },
];
export const PINNED_OPTIONS: { value: FilterPinned; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pinned", label: "Pinned" },
  { value: "unpinned", label: "Unpinned" },
];

export const DEFAULT_SORT: SortBy = "manual";

export function parseSortBy(v: string | null | undefined): SortBy {
  return SORT_OPTIONS.some((o) => o.value === v) ? (v as SortBy) : DEFAULT_SORT;
}

/** Where a device keeps an account's list choices ("guest" without one). Web: localStorage; app: SQLite prefs. */
export function listPrefKey(kind: "sort" | "tags", account: string | null): string {
  return `justnoted_${kind}:${account ?? "guest"}`;
}

export function parseTagIds(raw: string | null | undefined): string[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The filter button's badge: everything not at its default. */
export function activeFilterCount(f: { sort: SortBy; source: FilterSource; pinned: FilterPinned; tagIds: readonly string[] }): number {
  return f.tagIds.length + (f.sort === DEFAULT_SORT ? 0 : 1) + (f.source === "all" ? 0 : 1) + (f.pinned === "all" ? 0 : 1);
}

// ── Tags ────────────────────────────────────────────────────────────────────
// One vocabulary per account, but the same table also holds the tags a person
// puts on notes shared WITH them (shared_note_tags reuses `tags`). Outside the
// Shared view only "my" tags show: tags on my own notes, or not used on any
// shared note (just made, or in use nowhere).

/** Show a search box in a tag list above this many tags. */
export const TAG_SEARCH_OVER = 8;

export function tagUsage(noteTags: Record<string, string[]>, noteIds: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of noteIds) for (const t of noteTags[id] ?? []) out.set(t, (out.get(t) ?? 0) + 1);
  return out;
}

export function myTags(tags: readonly Tag[], noteTags: Record<string, string[]>, ownNoteIds: Iterable<string>, sharedTagIds: Iterable<string>): Tag[] {
  const onOwn = tagUsage(noteTags, ownNoteIds);
  const onShared = new Set(sharedTagIds);
  return tags.filter((t) => (onOwn.get(t.id) ?? 0) > 0 || !onShared.has(t.id));
}

export interface TagChoice {
  tag: Tag;
  count: number;
}

/** Most used first (in `scopeNoteIds`), then by name. In a notebook only tags used there (plus chosen ones). */
export function tagChoices(
  tags: readonly Tag[],
  noteTags: Record<string, string[]>,
  scopeNoteIds: Iterable<string>,
  opts: { inNotebook: boolean; selected: readonly string[] },
): TagChoice[] {
  const usage = tagUsage(noteTags, scopeNoteIds);
  return tags
    .map((tag) => ({ tag, count: usage.get(tag.id) ?? 0 }))
    .filter((c) => !opts.inNotebook || c.count > 0 || opts.selected.includes(c.tag.id))
    .sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name));
}

export function searchTags(list: TagChoice[], q: string): TagChoice[] {
  const s = q.trim().toLowerCase();
  return s ? list.filter((c) => c.tag.name.toLowerCase().includes(s)) : list;
}

// ── Manual order: drag to reorder ───────────────────────────────────────────

/**
 * Move `draggedId` to where `targetId` is in the manual list (as shown) and
 * number the list 1…n (order 0 means "new, not placed yet" to sortNotes, so
 * it's never given). Returns only the notes whose order changes, to save.
 * A pinned note stays among the pinned and an unpinned one among the
 * unpinned (manual sort keeps pinned notes first): a drop across the line
 * lands at the edge of its own group.
 */
export function reorderManual(list: readonly CombinedNote[], draggedId: string, targetId: string): { id: string; order: number }[] {
  const from = list.findIndex((n) => n.id === draggedId);
  let to = list.findIndex((n) => n.id === targetId);
  if (from < 0 || to < 0 || from === to) return [];
  const dragged = list[from];
  const pinnedCount = list.filter((n) => n.isPinned).length;
  if (dragged.isPinned) to = Math.min(to, pinnedCount - 1);
  else to = Math.max(to, pinnedCount);
  if (to === from) return [];
  const next = [...list];
  next.splice(from, 1);
  next.splice(to, 0, dragged);
  const out: { id: string; order: number }[] = [];
  next.forEach((n, i) => {
    if (n.order !== i + 1) out.push({ id: n.id, order: i + 1 });
  });
  return out;
}
