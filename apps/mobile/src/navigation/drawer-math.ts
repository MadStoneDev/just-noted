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
