// Bulk actions in the Notes panel (the web's bulk bar: Move, Delete; the app
// adds Tag and Pin): select several notes, then act on all of them. Notebooks
// and tags are for notes in the account, so local notes are left out of those
// two and the user is told how many. Pure, so tested.
import type { CombinedNote } from "@justnoted/core";

export function toggleId(sel: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(sel);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** The selected notes, in list order (gone ones dropped). */
export function selectedNotes(list: CombinedNote[], sel: ReadonlySet<string>): CombinedNote[] {
  return list.filter((n) => sel.has(n.id));
}

/** Drop ids that are no longer in the list (deleted elsewhere, filtered away). */
export function pruneSelection(sel: ReadonlySet<string>, list: CombinedNote[]): Set<string> {
  const ids = new Set(list.map((n) => n.id));
  return new Set([...sel].filter((id) => ids.has(id)));
}

/** Pin all unless every selected note is already pinned (then unpin all). */
export function pinAction(notes: CombinedNote[]): { pin: boolean; label: "Pin" | "Unpin" } {
  const pin = notes.some((n) => !n.isPinned);
  return { pin, label: pin ? "Pin" : "Unpin" };
}

/** Notebooks and tags: account notes only. */
export function accountOnly(notes: CombinedNote[]): { eligible: CombinedNote[]; skipped: number } {
  const eligible = notes.filter((n) => n.source === "supabase");
  return { eligible, skipped: notes.length - eligible.length };
}

/** Whether a tag is on all, some or none of the notes. */
export function tagState(noteIds: string[], tagId: string, noteTags: Record<string, string[] | undefined>): "all" | "some" | "none" {
  const n = noteIds.filter((id) => (noteTags[id] ?? []).includes(tagId)).length;
  return n === 0 ? "none" : n === noteIds.length ? "all" : "some";
}

/** "1 note" / "3 notes". */
export function notesWord(n: number): string {
  return `${n} ${n === 1 ? "note" : "notes"}`;
}

/** The delete confirmation (account notes go to Trash; local notes are deleted). */
export function deleteConfirm(notes: CombinedNote[]): { title: string; message: string; confirm: string } {
  const toTrash = notes.filter((n) => n.source === "supabase").length;
  const local = notes.length - toTrash;
  const parts: string[] = [];
  if (toTrash) parts.push(`${notesWord(toTrash)} ${toTrash === 1 ? "goes" : "go"} to Trash, where you can restore ${toTrash === 1 ? "it" : "them"}.`);
  if (local) parts.push(`${notesWord(local)} saved only on this phone ${local === 1 ? "is" : "are"} deleted for good.`);
  return {
    title: `Delete ${notesWord(notes.length)}?`,
    message: parts.join(" "),
    confirm: toTrash && !local ? "Move to Trash" : "Delete",
  };
}

/** Said after Move or Tag left local notes out. */
export function skippedText(skipped: number, what: "moved" | "tagged"): string | null {
  if (!skipped) return null;
  return `${notesWord(skipped)} saved only on this phone ${skipped === 1 ? "wasn't" : "weren't"} ${what}: notebooks and tags are for notes in your account.`;
}
