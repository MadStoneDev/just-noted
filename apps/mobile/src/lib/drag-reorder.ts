// Long-press drag to reorder the notes list (Manual sort, as the web's drag).
// Pure, tested: which row a dragged note is over.

export interface RowBox {
  id: string;
  /** Top of the row in the list's content (px), and its height. */
  y: number;
  h: number;
}

/** A hold that moved less than this isn't a drag: it opens the note's menu (the long-press it used to be). */
export const DRAG_SLOP = 8;

/**
 * The row the dragged one's centre is over (content coordinates), or the
 * nearest end. Null when it hasn't left its own row.
 */
export function dropTarget(rows: readonly RowBox[], draggedId: string, centreY: number): string | null {
  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  let hit = sorted.find((r) => centreY >= r.y && centreY < r.y + r.h) ?? null;
  if (!hit) hit = centreY < sorted[0].y ? sorted[0] : sorted[sorted.length - 1];
  return hit.id === draggedId ? null : hit.id;
}

/** Auto-scroll speed (px per frame) when the finger is near the list's top or bottom edge. */
export function autoScrollStep(fingerY: number, top: number, height: number, edge = 56, max = 14): number {
  if (fingerY < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - fingerY) / edge));
  if (fingerY > top + height - edge) return Math.ceil(max * Math.min(1, (fingerY - (top + height - edge)) / edge));
  return 0;
}
