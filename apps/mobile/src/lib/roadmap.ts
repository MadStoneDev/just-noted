// The roadmap screen's pure logic (src/app/roadmap.tsx): the four lists and
// their counts, the optimistic vote, and the board cached for offline. No
// React Native imports, so it runs under Vitest.
import { defaultRoadmapTab, groupRoadmapItems, ROADMAP_LISTS, ROADMAP_PREFERRED_LIST } from "@justnoted/core/roadmap-tabs";

export { ROADMAP_LISTS, ROADMAP_PREFERRED_LIST };

/** A published item as read from roadmap_items, plus whether this account voted for it. */
export interface RoadmapItem {
  id: string;
  title: string;
  body: string;
  status: string;
  category: string | null;
  vote_count: number;
  sort_order: number;
  voted: boolean;
}

/** The columns the screen reads from roadmap_items (under RLS: published only). */
export const ROADMAP_ITEM_COLUMNS = "id, title, body, status, category, vote_count, sort_order";

export interface RoadmapList {
  status: string;
  label: string;
  items: RoadmapItem[];
  count: number;
}

/** The board as four lists in tab order, each with its count. */
export function roadmapLists(items: readonly RoadmapItem[]): RoadmapList[] {
  const groups = groupRoadmapItems(items);
  return ROADMAP_LISTS.map((l, i) => ({ status: l.status, label: l.label, items: groups[i], count: groups[i].length }));
}

/** The tab the screen opens on: In progress, or the first list with items. */
export function initialRoadmapTab(lists: readonly RoadmapList[]): number {
  return defaultRoadmapTab(
    lists.map((l) => l.count),
    ROADMAP_PREFERRED_LIST,
  );
}

/**
 * Rows from roadmap_items, in sort_order, with the account's votes. `votedIds`
 * null (a guest, or the votes request failed) keeps what `previous` said for
 * each item, so a failed refresh doesn't clear the account's votes.
 */
export function boardFromRows(
  rows: readonly Omit<RoadmapItem, "voted">[],
  votedIds: readonly string[] | null,
  previous: readonly RoadmapItem[] = [],
): RoadmapItem[] {
  const voted = votedIds ? new Set(votedIds) : new Set(previous.filter((p) => p.voted).map((p) => p.id));
  return [...rows]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body ?? "",
      status: r.status,
      category: r.category ?? null,
      vote_count: r.vote_count ?? 0,
      sort_order: r.sort_order ?? 0,
      voted: voted.has(r.id),
    }));
}

// ── Votes ─────────────────────────────────────────────────────────────────────

export interface VoteState {
  items: RoadmapItem[];
  /** Items with a vote on its way: what they were before the tap (for a revert). */
  pending: Record<string, { voted: boolean; vote_count: number }>;
}

export type VoteAction =
  | { type: "loaded"; items: RoadmapItem[] }
  | { type: "reset"; items: RoadmapItem[] }
  | { type: "toggle"; id: string }
  | { type: "settled"; id: string; voted: boolean; count: number }
  | { type: "failed"; id: string };

function patch(items: RoadmapItem[], id: string, p: Partial<RoadmapItem>): RoadmapItem[] {
  return items.map((it) => (it.id === id ? { ...it, ...p } : it));
}

/**
 * toggle: flips the vote at once (count ±1) and remembers the item as it was;
 * a second tap while it's on its way is ignored. settled: the server's
 * {voted, count} wins. failed: back to how it was. loaded: a fresh board,
 * keeping the optimistic state of votes still on their way. reset: another
 * account's board (nothing on its way).
 */
export function voteReducer(state: VoteState, action: VoteAction): VoteState {
  switch (action.type) {
    case "reset":
      return { items: action.items, pending: {} };
    case "loaded": {
      let items = action.items;
      for (const id of Object.keys(state.pending)) {
        const cur = state.items.find((i) => i.id === id);
        if (cur) items = patch(items, id, { voted: cur.voted, vote_count: cur.vote_count });
      }
      return { ...state, items };
    }
    case "toggle": {
      const it = state.items.find((i) => i.id === action.id);
      if (!it || state.pending[action.id]) return state;
      return {
        items: patch(state.items, it.id, { voted: !it.voted, vote_count: Math.max(0, it.vote_count + (it.voted ? -1 : 1)) }),
        pending: { ...state.pending, [it.id]: { voted: it.voted, vote_count: it.vote_count } },
      };
    }
    case "settled": {
      const { [action.id]: _done, ...pending } = state.pending;
      return { items: patch(state.items, action.id, { voted: action.voted, vote_count: action.count }), pending };
    }
    case "failed": {
      const before = state.pending[action.id];
      if (!before) return state;
      const { [action.id]: _done, ...pending } = state.pending;
      return { items: patch(state.items, action.id, before), pending };
    }
  }
}

// ── Offline cache (the account's or the guest's last loaded board) ───────────

/** The pref key (SQLite meta) for an account's cached board, or the guest's. */
export function roadmapCacheKey(accountId: string | null): string {
  return `roadmap:board:${accountId ?? "guest"}`;
}

export interface CachedBoard {
  items: RoadmapItem[];
  /** When it was loaded (ms since epoch). */
  savedAt: number;
}

const CACHE_VERSION = 1;

export function serializeBoard(items: readonly RoadmapItem[], savedAt: number): string {
  return JSON.stringify({ v: CACHE_VERSION, savedAt, items });
}

function isItem(x: unknown): x is RoadmapItem {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.title === "string" &&
    typeof o.status === "string" &&
    typeof o.vote_count === "number" &&
    typeof o.sort_order === "number"
  );
}

/** The cached board, or null when there is none or it can't be read (never throws). */
export function parseBoard(raw: string | null | undefined): CachedBoard | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { v?: unknown; savedAt?: unknown; items?: unknown };
    if (o?.v !== CACHE_VERSION || !Array.isArray(o.items)) return null;
    const items = o.items.filter(isItem).map((i) => ({
      ...i,
      body: typeof i.body === "string" ? i.body : "",
      category: typeof i.category === "string" ? i.category : null,
      voted: i.voted === true,
    }));
    return { items, savedAt: typeof o.savedAt === "number" ? o.savedAt : 0 };
  } catch {
    return null;
  }
}

// ── Suggestions ──────────────────────────────────────────────────────────────

export const SUGGESTION_TITLE_MAX = 120;
export const SUGGESTION_BODY_MAX = 2000;

/** Whether the suggestion form can be sent (the server trims and checks again). */
export function canSendSuggestion(title: string, category: "fix" | "feature" | null): boolean {
  return title.trim().length > 0 && (category === "fix" || category === "feature");
}
