// The notes list's sort and filters on the phone: the web's options and
// rules (packages/core list-options), so both offer the same names in the
// same order: Sort (Manual, the default; Last edited; Created; Title A–Z;
// Notebook), Source (All / Local / Cloud), Pinned (All / Pinned / Unpinned)
// and Tags. Sort and tags are remembered per account; source and pinned are
// for the session, as on the web.
export {
  activeFilterCount,
  DEFAULT_SORT,
  listPrefKey,
  myTags,
  parseSortBy,
  parseTagIds,
  PINNED_OPTIONS,
  searchTags,
  SORT_OPTIONS,
  SOURCE_OPTIONS,
  TAG_SEARCH_OVER,
  tagChoices,
  tagUsage,
  type TagChoice,
} from "@justnoted/core/list-options";
export { SORT_LABELS, type FilterPinned, type FilterSource, type SortBy } from "@justnoted/core/filter-notes";

/** Short chip labels for an active source / pinned filter. */
export const SOURCE_CHIP: Record<"local" | "cloud", string> = { local: "Local", cloud: "Cloud" };
export const PINNED_CHIP: Record<"pinned" | "unpinned", string> = { pinned: "Pinned", unpinned: "Unpinned" };
