import { describe, expect, it } from "vitest";
import { sheetDragCloses } from "./bottom-sheet-math";

describe("sheetDragCloses", () => {
  it("a long drag or a quick flick down closes; a nudge doesn't", () => {
    expect(sheetDragCloses(120, 0)).toBe(true);
    expect(sheetDragCloses(30, 1200)).toBe(true);
    expect(sheetDragCloses(30, 100)).toBe(false);
    expect(sheetDragCloses(5, 2000)).toBe(false);
  });
});
