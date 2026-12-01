// The notes list's remembered choices (sort + tag filter), kept per ACCOUNT on
// this browser (core listPrefKey: "justnoted_sort:<account|guest>",
// "justnoted_tags:<account|guest>"), the same rule the app uses. Older builds
// kept one sort per browser under "justnoted_sort"; it moves once into the
// first account that loads with no sort of its own, then goes.
import { DEFAULT_SORT, listPrefKey, parseSortBy, parseTagIds } from "@justnoted/core/list-options";
import type { SortBy } from "@justnoted/core/filter-notes";

export const LEGACY_SORT_KEY = "justnoted_sort";

export interface ListPrefs {
  sortBy: SortBy;
  filterTagIds: string[];
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Read an account's choices (null = guest), migrating the old global sort. */
export function readListPrefs(account: string | null): ListPrefs {
  const ls = storage();
  if (!ls) return { sortBy: DEFAULT_SORT, filterTagIds: [] };
  const sortKey = listPrefKey("sort", account);
  try {
    const legacy = ls.getItem(LEGACY_SORT_KEY);
    if (legacy !== null) {
      if (ls.getItem(sortKey) === null) ls.setItem(sortKey, parseSortBy(legacy));
      ls.removeItem(LEGACY_SORT_KEY);
    }
    return {
      sortBy: parseSortBy(ls.getItem(sortKey)),
      filterTagIds: parseTagIds(ls.getItem(listPrefKey("tags", account))),
    };
  } catch {
    return { sortBy: DEFAULT_SORT, filterTagIds: [] };
  }
}

export function writeListSort(account: string | null, sortBy: SortBy): void {
  try {
    storage()?.setItem(listPrefKey("sort", account), sortBy);
  } catch {
    /* storage unavailable */
  }
}

export function writeListTags(account: string | null, tagIds: readonly string[]): void {
  try {
    storage()?.setItem(listPrefKey("tags", account), JSON.stringify(tagIds));
  } catch {
    /* storage unavailable */
  }
}
