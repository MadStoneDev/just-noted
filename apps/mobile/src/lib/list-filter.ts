// The notes list's filter sheet (round 5): sort and tags. Pure, tested.
//
// Tags are one vocabulary per account, but the same table also holds the
// tags a person puts on notes shared WITH them (shared_note_tags reuses
// `tags`). Outside the Shared view only "my" tags show: tags on my own notes,
// or not used on any shared note (a tag just made, or one in use nowhere).
import type { Tag } from "@justnoted/core";

export type ListSort = "edited" | "created" | "title";
export const DEFAULT_SORT: ListSort = "edited";
export const SORT_OPTIONS: { value: ListSort; label: string }[] = [
  { value: "edited", label: "Last edited" },
  { value: "created", label: "Created" },
  { value: "title", label: "Title A–Z" },
];
export const SORT_LABEL: Record<ListSort, string> = { edited: "Last edited", created: "Created", title: "Title A–Z" };

export function parseSort(v: string | null): ListSort {
  return v === "created" || v === "title" || v === "edited" ? v : DEFAULT_SORT;
}

/** Show a search box in the tag list above this many tags. */
export const TAG_SEARCH_OVER = 8;

/** How many of `noteIds` carry each tag. */
export function tagUsage(noteTags: Record<string, string[]>, noteIds: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of noteIds) for (const t of noteTags[id] ?? []) out.set(t, (out.get(t) ?? 0) + 1);
  return out;
}

/** My tags (not the ones only used on notes shared with me). */
export function myTags(tags: readonly Tag[], noteTags: Record<string, string[]>, ownNoteIds: Iterable<string>, sharedTagIds: Iterable<string>): Tag[] {
  const onOwn = tagUsage(noteTags, ownNoteIds);
  const onShared = new Set(sharedTagIds);
  return tags.filter((t) => (onOwn.get(t.id) ?? 0) > 0 || !onShared.has(t.id));
}

export interface TagChoice {
  tag: Tag;
  count: number;
}

/**
 * The sheet's tag list: most used first (in `scopeNoteIds`), then by name.
 * In a notebook only tags used there show (plus any already chosen, so they
 * can be unticked).
 */
export function tagChoices(tags: readonly Tag[], noteTags: Record<string, string[]>, scopeNoteIds: Iterable<string>, opts: { inNotebook: boolean; selected: readonly string[] }): TagChoice[] {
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

/** The filter button's badge: chosen tags, plus one for a sort other than the default. */
export function activeFilterCount(sort: ListSort, tagIds: readonly string[]): number {
  return tagIds.length + (sort === DEFAULT_SORT ? 0 : 1);
}
