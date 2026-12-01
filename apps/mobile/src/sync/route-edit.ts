// Which file an editor change is written to. Normally the space the note is
// in. But the editor can hand over a last change for a note of an account
// that is no longer active (its final keystrokes arriving just after a switch
// or a sign-out): that change goes into THAT account's own file, where it waits
// for that account, never into the active account's. Pure, so it's tested.
import type { CombinedNote } from "@justnoted/core";
import type { SpaceStore } from "./space-store";

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EditTarget = { kind: "active" } | { kind: "other-account"; accountId: string } | { kind: "nowhere" };

export function editTarget(note: Pick<CombinedNote, "source" | "author">, activeAccount: string | null): EditTarget {
  if (note.source !== "supabase") return { kind: "active" }; // local notes: always the local space
  if (note.author && note.author !== activeAccount) {
    return ACCOUNT_ID.test(note.author) ? { kind: "other-account", accountId: note.author.toLowerCase() } : { kind: "nowhere" };
  }
  return activeAccount ? { kind: "active" } : { kind: "nowhere" };
}

/** Write a change for a note of an account that isn't active, into that account's store. */
export function writeParkedEdit(store: SpaceStore, noteId: string, markdown: string, now: number): boolean {
  return store.writeEdit(noteId, markdown, now);
}
