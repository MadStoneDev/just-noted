// Pure rules for notes shared with me (shared-notes.tsx), tested.
import type { SharedItem, SharedNote } from "@justnoted/api-client";
import type { CombinedNote } from "@justnoted/core";

/** The shared note as the editor takes it. */
export function sharedNoteAsCombined(n: SharedNote): CombinedNote {
  const t = (s?: string) => (s ? Date.parse(s) || 0 : 0);
  return {
    id: n.id,
    author: "",
    title: n.title ?? "",
    content: n.content ?? "",
    isPinned: false,
    isPrivate: false,
    isCollapsed: false,
    order: 0,
    createdAt: t(n.created_at),
    updatedAt: t(n.updated_at),
    source: "supabase",
    contentFormat: n.content_format === "html" ? "html" : "markdown",
    version: 1,
  };
}

type Answer = { ok: true; status: number; note?: SharedNote } | { ok: false; status: number; error: string; body?: Record<string, unknown> };

/**
 * What an open's answer means: the note; access gone (removed, unshared,
 * trashed, a password link) with what to say; or no answer (offline, server
 * not ready): keep what's on the phone.
 */
export function sharedOpenState(
  r: Answer,
  _cached: SharedNote | null,
): { kind: "ok"; note: SharedNote } | { kind: "gone"; message: string } | { kind: "unreachable" } {
  if (r.ok && r.note) return { kind: "ok", note: r.note };
  if (r.ok) return { kind: "unreachable" };
  if (r.status === 403 && (r.error === "PASSWORD_REQUIRED" || r.body?.requiresPassword)) {
    return { kind: "gone", message: "This link is protected with a password. Open it on the website." };
  }
  if (r.status === 403 || r.status === 404) return { kind: "gone", message: "This note isn't shared with you any more." };
  return { kind: "unreachable" };
}

/** The notes shared with me that the Shared panel keeps (the server's list, without my own notes). */
export function sharedWithMe(items: SharedItem[]): SharedItem[] {
  return items.filter((i) => i.source === "granted" || i.source === "saved");
}

// ── The Shared panel's lists (the web's shared-nav-list.tsx) ──────────────
/** The web's tabs: notes people gave me ("With me"), and links I saved ("Saved"). */
export type SharedTab = "withme" | "saved";
export type SharedSort = "manual" | "edited" | "added" | "title" | "owner";
export const SHARED_SORTS: SharedSort[] = ["manual", "edited", "added", "title", "owner"];
export const SHARED_SORT_LABELS: Record<SharedSort, string> = {
  manual: "Manual",
  edited: "Last edited",
  added: "Last added",
  title: "Title A–Z",
  owner: "By owner",
};
/** The web's default. */
export const DEFAULT_SHARED_SORT: SharedSort = "edited";

export function isSharedSort(v: unknown): v is SharedSort {
  return typeof v === "string" && (SHARED_SORTS as string[]).includes(v);
}

export const sourceOfTab = (tab: SharedTab): "granted" | "saved" => (tab === "withme" ? "granted" : "saved");

/**
 * One tab's list, as the web shows it: hidden ones only with "Show hidden"
 * (saved notes are never hidden), my tag filter, then pinned first and the
 * chosen sort.
 */
export function arrangeShared(
  items: SharedItem[],
  opts: { tab: SharedTab; sort: SharedSort; showHidden: boolean; tagId?: string | null },
): SharedItem[] {
  const src = sourceOfTab(opts.tab);
  let arr = items.filter((i) => i.source === src);
  if (src === "granted" && !opts.showHidden) arr = arr.filter((i) => !i.hidden);
  if (opts.tagId) arr = arr.filter((i) => (i.tagIds ?? []).includes(opts.tagId!));
  const added = (x: SharedItem) => (x.createdAt ? Date.parse(x.createdAt) || 0 : 0);
  const edited = (x: SharedItem) => (x.updatedAt ? Date.parse(x.updatedAt) || 0 : 0);
  return [...arr].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    switch (opts.sort) {
      case "manual":
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || added(b) - added(a);
      case "title":
        return a.title.localeCompare(b.title);
      case "owner":
        return (a.owner || "").localeCompare(b.owner || "") || edited(b) - edited(a);
      case "added":
        return added(b) - added(a) || a.title.localeCompare(b.title);
      default:
        return edited(b) - edited(a) || a.title.localeCompare(b.title);
    }
  });
}

/** How many of my "With me" notes are hidden (the web's "Show hidden (n)"). */
export function hiddenCount(items: SharedItem[]): number {
  return items.filter((i) => i.source === "granted" && i.hidden).length;
}

/**
 * A manual drag in one tab (the web's handleReorderDrop): the tab's new order
 * of shortcodes, sent as is (sort_order = position), and the items with their
 * new sortOrder. Null when nothing moves.
 */
export function reorderShared(
  items: SharedItem[],
  shown: SharedItem[],
  tab: SharedTab,
  dragged: string,
  target: string,
): { order: string[]; items: SharedItem[] } | null {
  const ordered = shown.map((i) => i.shortcode);
  const from = ordered.indexOf(dragged);
  const to = ordered.indexOf(target);
  if (from === -1 || to === -1 || from === to) return null;
  const next = [...ordered];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  const src = sourceOfTab(tab);
  const pos = new Map(next.map((sc, i) => [sc, i]));
  return {
    order: next,
    items: items.map((i) => (i.source === src && pos.has(i.shortcode) ? { ...i, sortOrder: pos.get(i.shortcode)! } : i)),
  };
}

/** The same item with a change (pin or hide), matched by source and shortcode. */
export function patchShared(items: SharedItem[], target: Pick<SharedItem, "source" | "shortcode">, patch: Partial<SharedItem>): SharedItem[] {
  return items.map((i) => (i.source === target.source && i.shortcode === target.shortcode ? { ...i, ...patch } : i));
}

/** "Can edit" / "View only" for a shared item or note. */
export function accessLabel(canEdit: boolean): string {
  return canEdit ? "Can edit" : "View only";
}
