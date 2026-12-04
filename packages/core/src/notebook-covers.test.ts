import { describe, expect, it } from "vitest";
import { COVER_GRADIENTS, coverPaint, goalProgress, parseGradient, parseWordGoal, shade, wordsIn } from "./notebook-covers";

describe("notebook covers", () => {
  it("stores gradients exactly as the web always has", () => {
    expect(COVER_GRADIENTS[0].value).toBe("linear-gradient(135deg, #f97316, #ec4899)");
    expect(parseGradient(COVER_GRADIENTS[0].value)).toEqual({ angle: 135, from: "#f97316", to: "#ec4899" });
    expect(parseGradient("red")).toBeNull();
  });

  it("paints each kind of cover", () => {
    expect(coverPaint({ coverType: "gradient", coverValue: "linear-gradient(135deg, #3b82f6, #14b8a6)" }, "https://x")).toEqual({
      kind: "gradient",
      angle: 135,
      from: "#3b82f6",
      to: "#14b8a6",
    });
    expect(coverPaint({ coverType: "photo", coverValue: "/covers/ocean.jpg" }, "https://justnoted.app/")).toEqual({ kind: "image", uri: "https://justnoted.app/covers/ocean.jpg" });
    expect(coverPaint({ coverType: "custom", coverValue: "https://r2.x/c.jpg?v=1" }, "https://x")).toEqual({ kind: "image", uri: "https://r2.x/c.jpg?v=1" });
    expect(coverPaint({ coverType: "color", coverValue: "#ffffff" }, "https://x")).toEqual({ kind: "gradient", angle: 150, from: shade("#ffffff"), to: "#ffffff" });
    expect(coverPaint({}, "https://x").kind).toBe("gradient");
  });

  it("shades like color-mix with black", () => {
    expect(shade("#ffffff")).toBe("#c7c7c7");
  });
});

describe("word goals", () => {
  const notes = [
    { notebookId: "a", content: "one two three" },
    { notebookId: "a", content: "four", deletedAt: 5 },
    { notebookId: "b", content: "five six" },
    { notebookId: null, content: "loose" },
  ];
  it("counts words in a notebook's notes, not trashed ones", () => {
    expect(wordsIn(["a"], notes)).toBe(3);
    expect(wordsIn(["a", "b"], notes)).toBe(5);
  });
  it("shows progress like the web", () => {
    expect(goalProgress(250, 1000)).toEqual({ pct: 25, label: "25% of 1,000" });
    expect(goalProgress(5000, 1000)?.pct).toBe(100);
    expect(goalProgress(10, 0)).toBeNull();
  });
  it("parses a typed goal", () => {
    expect(parseWordGoal("50,000")).toBe(50000);
    expect(parseWordGoal("")).toBe(0);
    expect(parseWordGoal("abc")).toBeNull();
    expect(parseWordGoal("99999999")).toBeNull();
  });
});
