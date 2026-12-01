// The two-stage drawer's rules (navigation/drawer.tsx), as pure functions so
// they're tested. Positions are how far the drawer is pulled out, in points:
//   stage 0 = closed, stage 1 = the side panel (panelW), stage 2 = panel + rail.
//
//  - A slow swipe moves at most ONE stage: open → panel → rail; closing,
//    rail → panel → closed. While dragging, the drawer can't go past the
//    stage next to where the swipe started.
//  - A slow swipe settles on the next stage once it's 35% of the way there,
//    otherwise it springs back.
//  - A fling (|velocity| ≥ FLING_VELOCITY) opening goes one stage out; a
//    fling closing closes everything at once.
//
// Marked as worklets: they run on the UI thread inside the gesture callbacks.

export const FLING_VELOCITY = 800; // points per second
export const SETTLE_FRACTION = 0.35;

export function stagePositions(panelW: number, railW: number): [number, number, number] {
  "worklet";
  return [0, panelW, panelW + railW];
}

/** The stage index nearest a position. */
export function nearestStage(p: number, panelW: number, railW: number): 0 | 1 | 2 {
  "worklet";
  const s = stagePositions(panelW, railW);
  let best: 0 | 1 | 2 = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(p - s[i]) < Math.abs(p - s[best])) best = i as 0 | 1 | 2;
  return best;
}

/** Where a drag that started at `start` may move the drawer: one stage either way. */
export function dragRange(start: number, panelW: number, railW: number): [number, number] {
  "worklet";
  const s = stagePositions(panelW, railW);
  const i = nearestStage(start, panelW, railW);
  return [s[Math.max(0, i - 1)], s[Math.min(2, i + 1)]];
}

export function clampDrag(start: number, translation: number, panelW: number, railW: number): number {
  "worklet";
  const [lo, hi] = dragRange(start, panelW, railW);
  return Math.min(hi, Math.max(lo, start + translation));
}

/** Where the drawer settles when the finger lifts. */
export function settleTarget(start: number, p: number, velocityX: number, panelW: number, railW: number): number {
  "worklet";
  const s = stagePositions(panelW, railW);
  const i = nearestStage(start, panelW, railW);
  if (velocityX <= -FLING_VELOCITY) return 0;
  if (velocityX >= FLING_VELOCITY) return s[Math.min(2, i + 1)];
  const from = s[i];
  if (p > from) {
    const next = s[Math.min(2, i + 1)];
    return next > from && p - from >= (next - from) * SETTLE_FRACTION ? next : from;
  }
  if (p < from) {
    const prev = s[Math.max(0, i - 1)];
    return from > prev && from - p >= (from - prev) * SETTLE_FRACTION ? prev : from;
  }
  return from;
}

/**
 * Whether the scrim over the editor takes touches (tap or drag to close).
 * Only while open: navigation/drawer.tsx mounts the scrim's GestureDetector
 * only then, because a mounted detector claims every touch in its bounds
 * (drawer-touch.test.ts).
 */
export function scrimTakesTouches(stage: 0 | 1 | 2): boolean {
  return stage !== 0;
}

export interface DrawerLayout {
  railW: number;
  panelW: number;
  /** Rail + panel: the drawer's full width (= the screen width). */
  total: number;
  /** How far the drawer is pulled out at each stage. */
  stages: [number, number, number];
}

/**
 * Widths for a screen `screenW` wide:
 *  - stage 1: the panel alone, screen width minus the rail, so a rail-wide
 *    strip of the editor stays visible on the right;
 *  - stage 2: the rail slides in on the left and the panel shifts right by
 *    the rail's width, so rail + panel fill the screen exactly.
 */
export function drawerLayout(screenW: number, railW: number): DrawerLayout {
  "worklet";
  const panelW = Math.max(0, Math.round(screenW) - railW);
  return { railW, panelW, total: panelW + railW, stages: stagePositions(panelW, railW) };
}

/** The drawer's translateX for a pull-out position: the rail sits off-screen left until stage 2. */
export function drawerTranslateX(pos: number, layout: DrawerLayout): number {
  "worklet";
  return pos - layout.total;
}

// ── Opening the closed drawer: a rightward swipe from anywhere ─────────────
// Not edge-only: Android's Back gesture owns the screen edges. The swipe
// activates only once it's clearly rightward and horizontal, so taps,
// vertical scrolling, text selection and leftward swipes (tick a task) are
// left alone, and never when it starts on something that scrolls sideways
// (a wide table or code block in the note). The formatting bar isn't covered
// by the opening gesture at all (navigation/drawer.tsx).

export const OPEN_ACTIVATE_DX = 16;
export const OPEN_FAIL_DY = 12;
/** A press held this long before moving is a long-press (text selection), not a swipe. */
export const OPEN_LONG_PRESS_MS = 350;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function pointInRects(x: number, y: number, rects: readonly Rect[]): boolean {
  "worklet";
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
  }
  return false;
}

export type OpenDecision = "wait" | "activate" | "fail";

export function openSwipeDecision(dx: number, dy: number, msSinceDown: number, startsOnScrollable: boolean): OpenDecision {
  "worklet";
  if (startsOnScrollable) return "fail";
  if (dx < -8) return "fail"; // leftward: a task swipe, scrolling, selecting
  if (Math.abs(dy) > OPEN_FAIL_DY && Math.abs(dy) > Math.abs(dx)) return "fail"; // vertical scroll
  if (dx >= OPEN_ACTIVATE_DX && dx > Math.abs(dy) * 1.5) {
    // Moved only after a long-press: dragging a selection, not opening the drawer.
    return msSinceDown > OPEN_LONG_PRESS_MS && dx < OPEN_ACTIVATE_DX + 4 ? "fail" : "activate";
  }
  if (msSinceDown > OPEN_LONG_PRESS_MS && Math.abs(dx) < 6 && Math.abs(dy) < 6) return "fail";
  return "wait";
}

// ── The dimming and the status bar while the drawer is out ─────────────────

/**
 * Where the dimming starts: the drawer's right edge. The drawer's right edge
 * is at `pos` (translateX = pos − total, width total), so the dimming covers
 * only the editor still showing to the right of it, never the drawer.
 */
export function scrimLeft(pos: number): number {
  "worklet";
  return Math.max(0, pos);
}

/**
 * Status-bar icons that read on a background colour (#rgb or #rrggbb):
 * "dark" icons on a light background, "light" icons on a dark one (WCAG
 * relative luminance, split at the point of equal contrast with black and white).
 */
export function statusBarStyleOn(hex: string): "light" | "dark" {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return "dark";
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.179 ? "dark" : "light";
}
