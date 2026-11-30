import { describe, expect, it } from "vitest";
import { barBottomPadding } from "./bar-inset";

describe("formatting bar bottom padding", () => {
  it("clears the gesture bar / home indicator with the keyboard down", () => {
    expect(barBottomPadding(24, 0)).toBe(24); // Android gesture nav
    expect(barBottomPadding(48, 0)).toBe(48); // 3-button nav
    expect(barBottomPadding(34, 0)).toBe(34); // iPhone home indicator
  });
  it("no gap with the keyboard up", () => {
    expect(barBottomPadding(34, 1)).toBe(0);
  });
  it("follows the keyboard animation, clamped", () => {
    expect(barBottomPadding(40, 0.5)).toBe(20);
    expect(barBottomPadding(40, 1.2)).toBe(0);
    expect(barBottomPadding(40, -0.1)).toBe(40);
  });
});
