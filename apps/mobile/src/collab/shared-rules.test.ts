import { describe, expect, it } from "vitest";
import type { SharedItem, SharedNote } from "@justnoted/api-client";
import { sharedNoteAsCombined, sharedOpenState, sortSharedItems } from "./shared-rules";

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

  it("lists pinned first, then most recently edited; hidden and my own shares left out", () => {
    const item = (shortcode: string, over: Partial<SharedItem> = {}): SharedItem => ({ shortcode, title: shortcode, source: "granted", ...over });
    const out = sortSharedItems([
      item("old", { updatedAt: "2026-11-01T00:00:00Z" }),
      item("new", { updatedAt: "2026-12-01T00:00:00Z" }),
      item("pin", { updatedAt: "2026-10-01T00:00:00Z", pinned: true }),
      item("hid", { hidden: true }),
      item("mine", { source: "owned" }),
    ]);
    expect(out.map((i) => i.shortcode)).toEqual(["pin", "new", "old"]);
  });
});
