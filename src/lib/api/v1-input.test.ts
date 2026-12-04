import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/redis", () => ({ redis: {} }));

import { parseCreateNotebook, parseSaveVersion, parseUpdateNotebook, parseVersionRange } from "./v1-input";

const UUID = "3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f60";

describe("v1 input parsing", () => {
  it("create notebook: name required, known fields typed, unknown fields dropped", () => {
    expect(parseCreateNotebook(undefined)).toEqual({ ok: false, error: "Invalid data" });
    expect(parseCreateNotebook({ colour: "blue" })).toEqual({ ok: false, error: "Invalid name" });
    expect(parseCreateNotebook({ name: "A", colour: "blue", isPrivate: true, parentId: UUID, description: null, owner: "x" })).toEqual({
      ok: true,
      value: { name: "A", colour: "blue", isPrivate: true, parentId: UUID, description: null },
    });
    expect(parseCreateNotebook({ name: "A", parentId: "nope" })).toEqual({ ok: false, error: "Invalid parentId" });
    expect(parseCreateNotebook({ name: "A", isPrivate: "yes" })).toEqual({ ok: false, error: "Invalid isPrivate" });
  });

  it("update notebook: parentId null means top level; orders are non-negative integers", () => {
    expect(parseUpdateNotebook({ parentId: null, sortIndex: 2, displayOrder: 0 })).toEqual({ ok: true, value: { parentId: null, sortIndex: 2, displayOrder: 0 } });
    expect(parseUpdateNotebook({ isPrivate: false, isHidden: false })).toEqual({ ok: true, value: { isPrivate: false, isHidden: false } });
    expect(parseUpdateNotebook({ isHidden: "no" })).toEqual({ ok: false, error: "Invalid isHidden" });
    expect(parseUpdateNotebook({ coverType: "color", coverValue: "#14b8a6" })).toEqual({ ok: true, value: { coverType: "color", coverValue: "#14b8a6" } });
    expect(parseUpdateNotebook({ coverType: "photo", coverValue: "/covers/x.jpg" })).toEqual({ ok: false, error: "Invalid cover photo" });
    expect(parseUpdateNotebook({ coverType: "photo", coverValue: "/covers/ocean.jpg" })).toEqual({ ok: true, value: { coverType: "photo", coverValue: "/covers/ocean.jpg" } });
    expect(parseUpdateNotebook({ coverType: "gradient", coverValue: "linear-gradient(135deg, #f97316, #ec4899)" }).ok).toBe(true);
    expect(parseUpdateNotebook({ coverType: "gradient", coverValue: "url(evil)" })).toEqual({ ok: false, error: "Invalid cover gradient" });
    expect(parseUpdateNotebook({ coverType: "custom", coverValue: "https://x/y.jpg" })).toEqual({ ok: false, error: "Invalid cover" });
    expect(parseUpdateNotebook({ wordGoal: 50000 })).toEqual({ ok: true, value: { wordGoal: 50000 } });
    expect(parseUpdateNotebook({ wordGoal: -1 })).toEqual({ ok: false, error: "Invalid wordGoal" });
    expect(parseUpdateNotebook({ coverType: "color", coverValue: "red; drop" })).toEqual({ ok: false, error: "Invalid cover colour" });
    expect(parseUpdateNotebook({ sortIndex: -1 })).toEqual({ ok: false, error: "Invalid sortIndex" });
    expect(parseUpdateNotebook({ goal: 5 })).toEqual({ ok: false, error: "Invalid goal" });
    expect(parseUpdateNotebook({})).toEqual({ ok: false, error: "Invalid data: no fields" });
  });

  it("save version: defaults, allowed reasons only", () => {
    expect(parseSaveVersion({ title: "t", content: "c" })).toEqual({ ok: true, value: { title: "t", content: "c", contentFormat: "markdown", reason: "autosave", noteVersion: undefined } });
    expect(parseSaveVersion({ title: "t", content: "c", reason: "safety", contentFormat: "html", noteVersion: 4 })).toMatchObject({ ok: true, value: { reason: "safety", contentFormat: "html", noteVersion: 4 } });
    expect(parseSaveVersion({ title: "t", content: "c", reason: "transfer" })).toEqual({ ok: false, error: "Invalid reason" });
    expect(parseSaveVersion({ title: "t", content: "c", contentFormat: "pdf" })).toEqual({ ok: false, error: "Invalid contentFormat" });
  });

  it("version range from the query string", () => {
    expect(parseVersionRange("https://x/a?from=2026-01-01T00:00:00Z")).toEqual({ ok: true, value: { from: "2026-01-01T00:00:00Z", to: null } });
    expect(parseVersionRange("https://x/a?to=bad")).toEqual({ ok: false, error: "Invalid to" });
  });
});
