// Where each note was scrolled to on this device, so reopening a note (or
// reloading the page) puts the reader back where they were. Kept in
// localStorage, newest first, capped so it never grows without bound.

const KEY = "jn_note_scroll";
export const NOTE_SCROLL_MAX = 100;

type ScrollMap = Record<string, { y: number; at: number }>;

function readAll(): ScrollMap {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as ScrollMap) : {};
  } catch {
    return {};
  }
}

export function readNoteScroll(noteId: string): number | null {
  const e = readAll()[noteId];
  return e && typeof e.y === "number" && e.y >= 0 ? e.y : null;
}

export function writeNoteScroll(noteId: string, y: number, now = Date.now()): void {
  try {
    const all = readAll();
    if (y <= 0) delete all[noteId];
    else all[noteId] = { y: Math.round(y), at: now };
    const ids = Object.keys(all);
    if (ids.length > NOTE_SCROLL_MAX) {
      ids.sort((a, b) => all[b].at - all[a].at);
      for (const id of ids.slice(NOTE_SCROLL_MAX)) delete all[id];
    }
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable */
  }
}
