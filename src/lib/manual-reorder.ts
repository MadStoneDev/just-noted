// Drag to reorder in the Manual sort: where the dragged note goes, as order
// changes to save. Pure.
import { reorderManual } from "@justnoted/core/list-options";
import { normaliseOrdering, sortNotes } from "@justnoted/core/notes-utils";
import type { CombinedNote } from "@/types/combined-notes";

/**
 * Move `draggedId` to where `targetId` (the visible note it was dropped on)
 * sits, within the FULL manual list — every live note, not just the ones a
 * notebook/search/filter shows — so the new numbers never collide with hidden
 * notes'. The list is ordered as the manual sort shows it (normaliseOrdering,
 * then sortNotes), but each entry keeps its ORIGINAL order so only notes whose
 * stored order really changes are returned. The app does the same.
 */
export function manualReorderChanges(
  notes: readonly CombinedNote[],
  draggedId: string,
  targetId: string,
): { id: string; order: number }[] {
  const live = notes.filter((n) => !n.deletedAt);
  const byId = new Map(live.map((n) => [n.id, n]));
  const full = sortNotes(normaliseOrdering(live), null)
    .map((n) => byId.get(n.id))
    .filter((n): n is CombinedNote => !!n);
  return reorderManual(full, draggedId, targetId);
}
