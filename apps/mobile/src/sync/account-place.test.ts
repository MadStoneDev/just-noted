import { describe, expect, it } from "vitest";
import type { CombinedNote } from "@justnoted/core";
import { firstNoteToOpen, switchSettled } from "./account-place";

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
