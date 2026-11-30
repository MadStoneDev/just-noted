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
