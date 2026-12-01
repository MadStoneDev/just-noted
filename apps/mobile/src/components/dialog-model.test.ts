import { describe, expect, it } from "vitest";
import { dialogLayout } from "./dialog-model";

describe("dialogLayout", () => {
  it("no buttons: one OK that also dismisses", () => {
    const l = dialogLayout([]);
    expect(l.buttons.map((b) => [b.text, b.kind])).toEqual([["OK", "primary"]]);
    expect(l.dismiss?.text).toBe("OK");
  });
  it("cancel + action side by side, cancel first; tap outside = cancel", () => {
    const l = dialogLayout([{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive" }]);
    expect(l.stacked).toBe(false);
    expect(l.buttons.map((b) => b.kind)).toEqual(["cancel", "destructive"]);
    expect(l.dismiss?.text).toBe("Cancel");
  });
  it("three buttons stack, main action first, cancel last", () => {
    const l = dialogLayout([{ text: "OK", style: "cancel" }, { text: "Retry" }, { text: "Sign in" }]);
    expect(l.stacked).toBe(true);
    expect(l.buttons.map((b) => [b.text, b.kind])).toEqual([["Sign in", "primary"], ["Retry", "secondary"], ["OK", "cancel"]]);
  });
  it("two actions without a cancel: no tap-outside action", () => {
    expect(dialogLayout([{ text: "Keep" }, { text: "Move" }]).dismiss).toBeNull();
  });
  it("long labels stack", () => {
    expect(dialogLayout([{ text: "Keep on this phone", style: "cancel" }, { text: "Move" }]).stacked).toBe(true);
  });
});
