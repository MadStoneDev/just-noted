// Which note an account opens (PLAN.md §4 "Account switching": each account
// reopens its own place). Pure, so it's tested.
import type { CombinedNote } from "@justnoted/core";

/**
 * The note to open when a space has nothing remembered: the first of the
 * account's own notes (never a local note, which would then be remembered as
 * the account's place), or, without an account, the first local note. While
 * the account's notes are still loading: nothing yet.
 */
export function firstNoteToOpen(list: CombinedNote[], signedIn: boolean, accountLoading: boolean): string | null {
  if (signedIn) {
    if (accountLoading) return null;
    return (list.find((n) => n.source === "supabase") ?? list[0])?.id ?? null;
  }
  return list[0]?.id ?? null;
}

/** The "Switching to …" screen stays until the target account is active and has something to show (or its first load finished). */
export function switchSettled(target: string | null, activeAccount: string | null, hasNotes: boolean, firstLoadDone: boolean): boolean {
  if (!target) return true;
  return activeAccount === target && (hasNotes || firstLoadDone);
}

/** Where each space keeps its open note (SQLite meta). */
export const ACTIVE_NOTE_KEY = "activeNoteId";

export interface NotePlace {
  /** The space the id belongs to ("local" or the account id). */
  key: string;
  id: string | null;
}

/**
 * The open note for the space on screen, available on the very first render
 * (so nothing can mistake "not read yet" for "nothing open" and replace it).
 * After a switch, until the new space's own choice is set, its remembered
 * note is read straight from its store.
 */
export function resolvePlace(place: NotePlace, spaceKey: string, readStored: () => string | null): string | null {
  return place.key === spaceKey ? place.id : readStored();
}
