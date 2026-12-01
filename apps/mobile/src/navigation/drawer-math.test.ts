import { describe, expect, it } from "vitest";
import { clampDrag, dragRange, nearestStage, settleTarget, FLING_VELOCITY } from "./drawer-math";

const P = 300; // panel
const R = 72; // rail

describe("two-stage drawer", () => {
  it("first swipe opens the panel, second reveals the rail", () => {
    expect(settleTarget(0, 200, 300, P, R)).toBe(P);
    expect(settleTarget(P, P + 40, 300, P, R)).toBe(P + R);
  });

  it("a slow swipe can't skip a stage", () => {
    expect(dragRange(0, P, R)).toEqual([0, P]);
    expect(clampDrag(0, 999, P, R)).toBe(P);
    expect(dragRange(P + R, P, R)).toEqual([P, P + R]);
    expect(clampDrag(P + R, -999, P, R)).toBe(P);
  });

  it("closing slowly: rail first, then the panel", () => {
    expect(settleTarget(P + R, P, -200, P, R)).toBe(P);
    expect(settleTarget(P, 80, -200, P, R)).toBe(0);
  });

  it("a fling closed closes both at once", () => {
    expect(settleTarget(P + R, P + 20, -FLING_VELOCITY, P, R)).toBe(0);
    expect(settleTarget(P + R, P + R - 5, -2000, P, R)).toBe(0);
  });

  it("a fling open goes one stage", () => {
    expect(settleTarget(0, 30, FLING_VELOCITY, P, R)).toBe(P);
    expect(settleTarget(P, P + 5, 3000, P, R)).toBe(P + R);
    expect(settleTarget(P + R, P + R, 3000, P, R)).toBe(P + R);
  });

  it("short slow drags spring back", () => {
    expect(settleTarget(0, P * 0.2, 100, P, R)).toBe(0);
    expect(settleTarget(P, P - P * 0.2, -100, P, R)).toBe(P);
    expect(settleTarget(P, P + R * 0.2, 100, P, R)).toBe(P);
  });

  it("nearest stage", () => {
    expect(nearestStage(10, P, R)).toBe(0);
    expect(nearestStage(P - 10, P, R)).toBe(1);
    expect(nearestStage(P + R - 1, P, R)).toBe(2);
  });
});

import { drawerLayout, drawerTranslateX } from "./drawer-math";

describe("drawer widths", () => {
  const RAIL = 72;
  for (const screenW of [360, 393, 412, 430]) {
    const L = drawerLayout(screenW, RAIL);
    // Where things are on screen at a stage: the drawer's left edge, the rail, the panel, the editor strip.
    const at = (stage: 0 | 1 | 2) => {
      const left = drawerTranslateX(L.stages[stage], L);
      return {
        railFrom: left,
        railTo: left + RAIL,
        panelFrom: left + RAIL,
        panelTo: left + RAIL + L.panelW,
        editorVisible: screenW - Math.max(0, left + L.total),
      };
    };

    it(`${screenW}pt: stage 1 is the panel alone, leaving a rail-wide strip of the editor`, () => {
      expect(L.panelW).toBe(screenW - RAIL);
      const s = at(1);
      expect(s.panelFrom).toBe(0);
      expect(s.panelTo).toBe(screenW - RAIL);
      expect(s.railTo).toBe(0); // rail fully off-screen
      expect(s.editorVisible).toBe(RAIL);
    });

    it(`${screenW}pt: stage 2 is rail on the left + panel shifted right, filling the screen`, () => {
      const s = at(2);
      expect(s.railFrom).toBe(0);
      expect(s.panelFrom).toBe(RAIL);
      expect(s.panelTo).toBe(screenW);
      expect(L.total).toBe(screenW);
      expect(s.editorVisible).toBe(0);
    });

    it(`${screenW}pt: closed, the drawer is entirely off-screen`, () => {
      expect(at(0).panelTo).toBe(0);
      expect(at(0).editorVisible).toBe(screenW);
    });
  }

  it("stages are closed, panel, panel + rail", () => {
    expect(drawerLayout(400, 72).stages).toEqual([0, 328, 400]);
  });
});

import { openSwipeDecision, pointInRects, OPEN_ACTIVATE_DX, OPEN_LONG_PRESS_MS } from "./drawer-math";

describe("opening the drawer (rightward swipe from anywhere)", () => {
  it("a clear rightward swipe opens it, wherever it starts", () => {
    expect(openSwipeDecision(5, 1, 30, false)).toBe("wait");
    expect(openSwipeDecision(OPEN_ACTIVATE_DX, 2, 60, false)).toBe("activate");
    expect(openSwipeDecision(40, 10, 80, false)).toBe("activate");
  });

  it("leftward swipes never open it (tick a task, scroll a table back)", () => {
    expect(openSwipeDecision(-9, 0, 30, false)).toBe("fail");
    expect(openSwipeDecision(-60, 2, 80, false)).toBe("fail");
  });

  it("vertical scrolling isn't an opening swipe", () => {
    expect(openSwipeDecision(4, 20, 40, false)).toBe("fail");
    expect(openSwipeDecision(16, 30, 60, false)).toBe("fail");
    expect(openSwipeDecision(20, 18, 60, false)).toBe("wait"); // diagonal: not yet clear
  });

  it("a swipe that starts on a horizontally scrollable table or code block scrolls it instead", () => {
    expect(openSwipeDecision(80, 0, 60, true)).toBe("fail");
  });

  it("a long-press followed by a drag is text selection, not the drawer", () => {
    expect(openSwipeDecision(2, 1, OPEN_LONG_PRESS_MS + 50, false)).toBe("fail");
    expect(openSwipeDecision(OPEN_ACTIVATE_DX + 1, 0, OPEN_LONG_PRESS_MS + 50, false)).toBe("fail");
    // A fast, decisive swipe after a short pause still opens it.
    expect(openSwipeDecision(60, 2, OPEN_LONG_PRESS_MS + 50, false)).toBe("activate");
  });

  it("pointInRects", () => {
    const rects = [{ x: 20, y: 300, w: 300, h: 120 }];
    expect(pointInRects(100, 350, rects)).toBe(true);
    expect(pointInRects(100, 450, rects)).toBe(false);
    expect(pointInRects(100, 350, [])).toBe(false);
  });
});

describe("drawer dimming and status bar", () => {
  it("the dimming starts at the drawer's right edge", async () => {
    const { scrimLeft, drawerLayout, drawerTranslateX } = await import("./drawer-math");
    const layout = drawerLayout(390, 72);
    for (const pos of [0, 100, layout.panelW, layout.total]) {
      expect(scrimLeft(pos)).toBe(drawerTranslateX(pos, layout) + layout.total);
    }
    expect(scrimLeft(-5)).toBe(0);
  });

  it("dark icons on the light drawer, light icons on the dark one", async () => {
    const { statusBarStyleOn } = await import("./drawer-math");
    expect(statusBarStyleOn("#F2F5F4")).toBe("dark"); // light theme panel
    expect(statusBarStyleOn("#0A0C0C")).toBe("light"); // dark theme panel
    expect(statusBarStyleOn("#fff")).toBe("dark");
    expect(statusBarStyleOn("#000")).toBe("light");
  });
});
