// The roadmap's lists and the phone tab bar's rules, shared by the web
// (src/components/roadmap-view.tsx, below lg) and the app (apps/mobile
// src/app/roadmap.tsx), so both show the same lists and open on the same one.

/** The board's four lists, in order. Published items with any other status (declined) aren't shown. */
export const ROADMAP_LISTS = [
  { status: "under_review", label: "Under review" },
  { status: "planned", label: "Planned" },
  { status: "in_progress", label: "In progress" },
  { status: "shipped", label: "Shipped" },
] as const;

export type RoadmapListStatus = (typeof ROADMAP_LISTS)[number]["status"];

/** The list the board prefers to open on: In progress. */
export const ROADMAP_PREFERRED_LIST = ROADMAP_LISTS.findIndex((l) => l.status === "in_progress");

/**
 * Items split into ROADMAP_LISTS order, one array per list. Each list keeps
 * the input order (the board is read in sort_order); other statuses are dropped.
 */
export function groupRoadmapItems<T extends { status: string }>(items: readonly T[]): T[][] {
  const lists: T[][] = ROADMAP_LISTS.map(() => []);
  for (const it of items) {
    const i = ROADMAP_LISTS.findIndex((l) => l.status === it.status);
    if (i !== -1) lists[i].push(it);
  }
  return lists;
}

/**
 * Which list the phone view opens on: the preferred one (In progress) when it
 * has items, otherwise the first list that has any, otherwise the preferred one.
 */
export function defaultRoadmapTab(counts: number[], preferred: number): number {
  if ((counts[preferred] ?? 0) > 0) return preferred;
  const first = counts.findIndex((n) => n > 0);
  return first === -1 ? preferred : first;
}

/**
 * Roving-focus target for a key pressed on tab `current` of `total`, following
 * the WAI-ARIA tabs pattern (horizontal: arrows wrap, Home/End jump). Null when
 * the key isn't a tab-navigation key.
 */
export function nextTabIndex(key: string, current: number, total: number): number | null {
  switch (key) {
    case "ArrowRight":
      return (current + 1) % total;
    case "ArrowLeft":
      return (current - 1 + total) % total;
    case "Home":
      return 0;
    case "End":
      return total - 1;
    default:
      return null;
  }
}

/** The snap panel nearest a horizontal scroll offset, clamped to the list range. */
export function panelIndexAt(scrollLeft: number, panelWidth: number, total: number): number {
  if (panelWidth <= 0) return 0;
  return Math.max(0, Math.min(total - 1, Math.round(scrollLeft / panelWidth)));
}
