import { describe, expect, it } from "vitest";
import type { SharedItem, SharedNote } from "@justnoted/api-client";
import { arrangeShared, hiddenCount, patchShared, reorderShared, sharedNoteAsCombined, sharedOpenState, sharedWithMe } from "./shared-rules";

const NOTE: SharedNote = {
  id: "n1",
  title: "Plan",
  content: "hello",
  content_format: "markdown",
  updated_at: "2026-12-02T01:00:00Z",
  authorUsername: "ann",
  authorAvatar: null,
  canEdit: true,
};

describe("shared notes", () => {
  it("opens as an editor note (no pin, account source)", () => {
    expect(sharedNoteAsCombined(NOTE)).toMatchObject({ id: "n1", title: "Plan", content: "hello", source: "supabase", isPinned: false, updatedAt: Date.parse("2026-12-02T01:00:00Z") });
  });

  it("access removed or the note gone closes it; no answer keeps the phone's copy", () => {
    expect(sharedOpenState({ ok: true, status: 200, note: NOTE }, null)).toEqual({ kind: "ok", note: NOTE });
    expect(sharedOpenState({ ok: false, status: 403, error: "You don't have access to this note" }, NOTE)).toMatchObject({ kind: "gone" });
    expect(sharedOpenState({ ok: false, status: 404, error: "Shared note not found" }, NOTE)).toMatchObject({ kind: "gone" });
    expect(sharedOpenState({ ok: false, status: 403, error: "PASSWORD_REQUIRED" }, null)).toEqual({ kind: "gone", message: "This link is protected with a password. Open it on the website." });
    expect(sharedOpenState({ ok: false, status: 0, error: "Network request failed" }, NOTE)).toEqual({ kind: "unreachable" });
    expect(sharedOpenState({ ok: false, status: 503, error: "api_unavailable" }, null)).toEqual({ kind: "unreachable" });
  });

  const item = (shortcode: string, over: Partial<SharedItem> = {}): SharedItem => ({ shortcode, title: shortcode, source: "granted", ...over });
  const order = (xs: SharedItem[]) => xs.map((i) => i.shortcode);

  it("keeps only notes shared with me (my own shares aren't in Shared)", () => {
    expect(order(sharedWithMe([item("a"), item("b", { source: "saved" }), item("c", { source: "owned" })]))).toEqual(["a", "b"]);
  });

  it("the web's default: pinned first, then most recently edited; hidden ones only with Show hidden", () => {
    const items = [
      item("old", { updatedAt: "2026-11-01T00:00:00Z" }),
      item("new", { updatedAt: "2026-12-01T00:00:00Z" }),
      item("pin", { updatedAt: "2026-10-01T00:00:00Z", pinned: true }),
      item("hid", { hidden: true }),
      item("sav", { source: "saved" }),
    ];
    expect(order(arrangeShared(items, { tab: "withme", sort: "edited", showHidden: false }))).toEqual(["pin", "new", "old"]);
    expect(order(arrangeShared(items, { tab: "withme", sort: "edited", showHidden: true }))).toEqual(["pin", "new", "old", "hid"]);
    expect(order(arrangeShared(items, { tab: "saved", sort: "edited", showHidden: false }))).toEqual(["sav"]);
    expect(hiddenCount(items)).toBe(1);
  });

  it("the web's other sorts, pinned always first", () => {
    const items = [
      item("b", { title: "Beta", owner: "zed", createdAt: "2026-01-02T00:00:00Z", sortOrder: 0 }),
      item("a", { title: "Alpha", owner: "amy", createdAt: "2026-01-01T00:00:00Z", sortOrder: 2 }),
      item("c", { title: "Gamma", owner: "amy", createdAt: "2026-01-03T00:00:00Z", sortOrder: 1, pinned: true }),
    ];
    const by = (sort: "manual" | "added" | "title" | "owner") => order(arrangeShared(items, { tab: "withme", sort, showHidden: false }));
    expect(by("title")).toEqual(["c", "a", "b"]);
    expect(by("added")).toEqual(["c", "b", "a"]);
    expect(by("owner")).toEqual(["c", "a", "b"]);
    expect(by("manual")).toEqual(["c", "b", "a"]);
  });

  it("filters by my tag", () => {
    const items = [item("a", { tagIds: ["t1"] }), item("b")];
    expect(order(arrangeShared(items, { tab: "withme", sort: "edited", showHidden: false, tagId: "t1" }))).toEqual(["a"]);
  });

  it("a manual drag reorders one tab (sort_order = position) and leaves the other alone", () => {
    const items = [item("a", { sortOrder: 0 }), item("b", { sortOrder: 1 }), item("c", { sortOrder: 2 }), item("s", { source: "saved", sortOrder: 0 })];
    const shown = arrangeShared(items, { tab: "withme", sort: "manual", showHidden: false });
    const r = reorderShared(items, shown, "withme", "c", "a")!;
    expect(r.order).toEqual(["c", "a", "b"]);
    expect(order(arrangeShared(r.items, { tab: "withme", sort: "manual", showHidden: false }))).toEqual(["c", "a", "b"]);
    expect(r.items.find((i) => i.source === "saved")!.sortOrder).toBe(0);
    expect(reorderShared(items, shown, "withme", "a", "a")).toBeNull();
  });

  it("pin and hide change only that list's item", () => {
    const items = [item("x"), item("x", { source: "saved" })];
    const out = patchShared(items, { source: "saved", shortcode: "x" }, { pinned: true });
    expect(out.map((i) => !!i.pinned)).toEqual([false, true]);
  });
});
