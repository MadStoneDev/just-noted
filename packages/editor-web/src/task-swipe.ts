// Swipe left on a task item to tick it (again to untick), in the app's
// WebView editor. Pure, so it's tested. Leftward only: the app's drawer opens
// on rightward swipes, so the two never compete.

/** Horizontal travel (px, leftward) that ticks the item when the finger lifts. */
export const TASK_SWIPE_COMMIT = 56;
/** Travel before the swipe takes over from the page's vertical scroll. */
export const TASK_SWIPE_START = 12;
/** How far the item follows the finger, at most (px). */
export const TASK_SWIPE_MAX_SHIFT = 64;

export type TaskSwipeState = "undecided" | "swiping" | "ignored";

/** While the finger moves: does this touch become a task swipe, stay undecided, or belong to something else? */
export function taskSwipeMove(state: TaskSwipeState, dx: number, dy: number): TaskSwipeState {
  if (state !== "undecided") return state;
  if (Math.abs(dy) > TASK_SWIPE_START && Math.abs(dy) >= Math.abs(dx)) return "ignored"; // a scroll
  if (dx > TASK_SWIPE_START) return "ignored"; // rightward: not ours
  if (dx < -TASK_SWIPE_START && Math.abs(dx) > Math.abs(dy) * 1.5) return "swiping";
  return "undecided";
}

/** How far the item is drawn shifted while swiping (follows the finger, with resistance). */
export function taskSwipeShift(dx: number): number {
  if (dx >= 0) return 0;
  return -Math.min(TASK_SWIPE_MAX_SHIFT, Math.abs(dx) * 0.6);
}

/** When the finger lifts: toggle or not. */
export function taskSwipeCommits(state: TaskSwipeState, dx: number): boolean {
  return state === "swiping" && dx <= -TASK_SWIPE_COMMIT;
}
