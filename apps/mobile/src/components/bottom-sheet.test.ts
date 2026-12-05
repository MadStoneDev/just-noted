import { describe, expect, it } from "vitest";
import { keyboardLift, sheetBottomPadding, sheetDragCloses } from "./bottom-sheet-math";

describe("sheetDragCloses", () => {
  it("a long drag or a quick flick down closes; a nudge doesn't", () => {
    expect(sheetDragCloses(120, 0)).toBe(true);
    expect(sheetDragCloses(30, 1200)).toBe(true);
    expect(sheetDragCloses(30, 100)).toBe(false);
    expect(sheetDragCloses(5, 2000)).toBe(false);
  });
});

describe("keyboard lift", () => {
  it("lifts by the keyboard's height and never below zero", () => {
    expect(keyboardLift(-300)).toBe(300);
    expect(keyboardLift(0)).toBe(0);
    expect(keyboardLift(5)).toBe(0);
  });
  it("the sheet keeps the gesture-bar inset only while the keyboard is down", () => {
    expect(sheetBottomPadding(24, 0)).toBe(36);
    expect(sheetBottomPadding(24, 1)).toBe(12);
    expect(sheetBottomPadding(24, 0.5)).toBe(24);
  });
});
