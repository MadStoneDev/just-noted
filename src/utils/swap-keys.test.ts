import { describe, expect, it } from "vitest";
import { heldKeyFor, replayPlan, type HeldKey } from "./swap-keys";

const key = (k: string, mods: Partial<KeyboardEvent> = {}) =>
  heldKeyFor({ key: k, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...mods } as KeyboardEvent);

describe("keys held across an editor swap", () => {
  it("holds characters, Enter and Backspace; never shortcuts or navigation", () => {
    expect(key("a")).toEqual({ kind: "text", text: "a" });
    expect(key(" ")).toEqual({ kind: "text", text: " " });
    expect(key("Enter")).toEqual({ kind: "enter" });
    expect(key("Backspace")).toEqual({ kind: "backspace" });
    expect(key("s", { ctrlKey: true })).toBeNull();
    expect(key("ArrowLeft")).toBeNull();
    expect(key("Shift")).toBeNull();
    expect(key("a", { isComposing: true })).toBeNull();
  });

  it("replays as runs of text and paragraphs, Backspace undoing held keys only", () => {
    const t = (s: string): HeldKey[] => [...s].map((c) => ({ kind: "text", text: c }));
    expect(replayPlan([...t("ab"), { kind: "enter" }, ...t("c")])).toEqual([
      { kind: "text", text: "ab" },
      { kind: "enter" },
      { kind: "text", text: "c" },
    ]);
    expect(replayPlan([...t("abc"), { kind: "backspace" }])).toEqual([{ kind: "text", text: "ab" }]);
    expect(replayPlan([{ kind: "enter" }, { kind: "backspace" }, ...t("x")])).toEqual([{ kind: "text", text: "x" }]);
    expect(replayPlan([{ kind: "backspace" }])).toEqual([]);
  });
});
