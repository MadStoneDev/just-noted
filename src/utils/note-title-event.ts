// A note's title changed while it's open (a rename here, or a collaborator's
// arriving live: packages/editor-web/src/title-sync.ts). Lists that keep their
// own copy of titles (the Shared lists) follow it without a reload.

export const NOTE_TITLE_EVENT = "justnoted:note-title";

export interface NoteTitleDetail {
  title: string;
  /** The note's id (the owner's lists). */
  noteId?: string;
  /** Its share shortcode (a recipient's lists). */
  shortcode?: string;
}

export function announceNoteTitle(detail: NoteTitleDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<NoteTitleDetail>(NOTE_TITLE_EVENT, { detail }));
}

/** Items with this note's id or shortcode take the new title (the same array when none match). */
export function withNoteTitle<T extends { title: string; noteId?: string; shortcode?: string }>(items: T[], d: NoteTitleDetail): T[] {
  let changed = false;
  const out = items.map((i) => {
    const match = (d.noteId && i.noteId === d.noteId) || (d.shortcode && i.shortcode === d.shortcode);
    if (!match || i.title === d.title) return i;
    changed = true;
    return { ...i, title: d.title };
  });
  return changed ? out : items;
}
