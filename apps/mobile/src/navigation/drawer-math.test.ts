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
