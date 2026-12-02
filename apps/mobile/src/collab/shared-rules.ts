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

/** The Shared list's order (the web's default): pinned first, then most recently edited. Hidden ones aren't listed. */
export function sortSharedItems(items: SharedItem[]): SharedItem[] {
  const t = (s?: string | null) => (s ? Date.parse(s) || 0 : 0);
  return items
    .filter((i) => i.source !== "owned" && !i.hidden)
    .slice()
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || t(b.updatedAt ?? b.createdAt) - t(a.updatedAt ?? a.createdAt));
}

/** "Can edit" / "View only" for a shared item or note. */
export function accessLabel(canEdit: boolean): string {
  return canEdit ? "Can edit" : "View only";
}
