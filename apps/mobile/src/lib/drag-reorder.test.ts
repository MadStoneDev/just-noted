import { describe, expect, it } from "vitest";
import { autoScrollStep, dropTarget } from "./drag-reorder";

const rows = [
  { id: "a", y: 0, h: 60 },
  { id: "b", y: 60, h: 80 },
  { id: "c", y: 140, h: 60 },
];

describe("dropTarget", () => {
  it("the row under the dragged note's centre", () => {
    expect(dropTarget(rows, "a", 150)).toBe("c");
    expect(dropTarget(rows, "c", 10)).toBe("a");
  });
  it("still over itself: no move", () => {
    expect(dropTarget(rows, "b", 100)).toBeNull();
  });
  it("past either end: the end row", () => {
    expect(dropTarget(rows, "b", -40)).toBe("a");
    expect(dropTarget(rows, "a", 900)).toBe("c");
  });
});

describe("autoScrollStep", () => {
  it("scrolls near the edges, faster the closer", () => {
    expect(autoScrollStep(300, 0, 600)).toBe(0);
    expect(autoScrollStep(5, 0, 600)).toBeLessThan(0);
    expect(autoScrollStep(595, 0, 600)).toBeGreaterThan(0);
    expect(Math.abs(autoScrollStep(1, 0, 600))).toBeGreaterThan(Math.abs(autoScrollStep(50, 0, 600)));
  });
});
