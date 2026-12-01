/** A swipe down past this (px), or a quick flick, closes a bottom sheet. */
export const SHEET_CLOSE_DISTANCE = 80;
export const SHEET_CLOSE_VELOCITY = 800;

/** Does a finished drag close the sheet? */
export function sheetDragCloses(dy: number, vy: number): boolean {
  "worklet";
  return dy > SHEET_CLOSE_DISTANCE || (dy > 10 && vy > SHEET_CLOSE_VELOCITY);
}
