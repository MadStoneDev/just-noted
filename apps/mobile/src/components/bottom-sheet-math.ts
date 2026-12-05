/** A swipe down past this (px), or a quick flick, closes a bottom sheet. */
export const SHEET_CLOSE_DISTANCE = 80;
export const SHEET_CLOSE_VELOCITY = 800;

/** Does a finished drag close the sheet? */
export function sheetDragCloses(dy: number, vy: number): boolean {
  "worklet";
  return dy > SHEET_CLOSE_DISTANCE || (dy > 10 && vy > SHEET_CLOSE_VELOCITY);
}

/** How far a Modal's content must rise to clear the keyboard (keyboard-controller's height is ≤ 0). */
export function keyboardLift(keyboardHeight: number): number {
  "worklet";
  return Math.max(0, -keyboardHeight);
}

/**
 * A bottom sheet's own bottom padding: clear of the OS gesture bar while the
 * keyboard is down; just a little air once the keyboard (which covers that
 * bar) is up. `progress` runs 0 (down) … 1 (up).
 */
export function sheetBottomPadding(insetBottom: number, progress: number, gap = 12): number {
  "worklet";
  const p = Math.min(1, Math.max(0, progress));
  return gap + insetBottom * (1 - p);
}
