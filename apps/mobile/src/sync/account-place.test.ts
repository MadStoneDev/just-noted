import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { firstNoteToOpen, resolvePlace, switchSettled } from "./account-place";

const n = (id: string, source: "supabase" | "redis") => ({ id, source }) as CombinedNote;

describe("firstNoteToOpen", () => {
  it("an account opens its own first note, never a local one", () => {
    expect(firstNoteToOpen([n("l1", "redis"), n("a1", "supabase")], true, false)).toBe("a1");
  });
  it("waits while the account's notes load", () => {
    expect(firstNoteToOpen([n("l1", "redis")], true, true)).toBeNull();
  });
  it("an account with no notes yet: a local note is better than nothing", () => {
    expect(firstNoteToOpen([n("l1", "redis")], true, false)).toBe("l1");
  });
  it("no account: the first local note", () => {
    expect(firstNoteToOpen([n("l1", "redis")], false, false)).toBe("l1");
    expect(firstNoteToOpen([], false, false)).toBeNull();
  });
});

describe("switchSettled", () => {
  it("until the target is active and loaded", () => {
    expect(switchSettled(null, "a", false, false)).toBe(true);
    expect(switchSettled("b", "a", true, true)).toBe(false);
    expect(switchSettled("b", "b", false, false)).toBe(false);
    expect(switchSettled("b", "b", true, false)).toBe(true);
    expect(switchSettled("b", "b", false, true)).toBe(true);
  });
});

describe("resolvePlace (cold start reopens the last note)", () => {
  it("the remembered note is there on the first render, before any effect", () => {
    // What the provider's useState initialiser does on a cold start:
    const stored = "n42";
    const place = { key: "local", id: stored };
    expect(resolvePlace(place, "local", () => stored)).toBe("n42");
    // …so the main screen's "nothing open" check sees n42 and leaves it.
    expect(firstNoteToOpen([], false, false)).toBeNull();
  });
  it("after switching accounts, the new space's own remembered note", () => {
    expect(resolvePlace({ key: "acctA", id: "a1" }, "acctB", () => "b7")).toBe("b7");
    expect(resolvePlace({ key: "acctA", id: "a1" }, "acctB", () => null)).toBeNull();
  });
});
