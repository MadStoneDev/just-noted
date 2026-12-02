import { describe, expect, it } from "vitest";
import { colorForUser, noteShortcodeFromHref, notificationTarget, renderNotification } from "./collab-people";

describe("collaboration helpers", () => {
  it("a person's colour is fixed by their id (same on the web and the phone)", () => {
    const id = "6f1c2b9e-1111-4c4c-9999-aaaaaaaaaaaa";
    expect(colorForUser(id)).toBe(colorForUser(id));
    expect(colorForUser(id)).toMatch(/^#[0-9A-F]{6}$/);
  });

  it("renders a share notification with its link", () => {
    const v = renderNotification({
      id: "1",
      type: "shared_with_me",
      actor_id: "a",
      note_id: "n1",
      data: { actorName: "ann", noteTitle: "Plan", shortcode: "abc123XY" },
      read_at: null,
      created_at: "2026-12-02T00:00:00Z",
    });
    expect(v).toMatchObject({ title: "Note shared with you", body: "ann shared “Plan” with you.", href: "/n/abc123XY", isRead: false, noteId: "n1" });
  });

  it("opens my own note in my editor, anything else by its share link", () => {
    expect(noteShortcodeFromHref("/n/abc123XY")).toBe("abc123XY");
    expect(noteShortcodeFromHref(null)).toBeNull();
    const mine = (id: string) => id === "own";
    expect(notificationTarget({ href: "/n/abc123XY", noteId: "own" }, mine)).toEqual({ kind: "own", noteId: "own" });
    expect(notificationTarget({ href: "/n/abc123XY", noteId: "theirs" }, mine)).toEqual({ kind: "shared", shortcode: "abc123XY" });
    expect(notificationTarget({ href: null, noteId: "theirs" }, mine)).toBeNull();
  });
});
