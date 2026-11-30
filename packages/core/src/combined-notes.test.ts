import { describe, expect, it } from "vitest";
import {
  cloneNote,
  combiToRedis,
  combiToSupabase,
  createNote,
  redisToCombi,
  safeConvertNote,
  supabaseToCombi,
  type SupabaseNote,
} from "./combined-notes";

const row = {
  id: "n1",
  author: "u1",
  title: "T",
  content: "body",
  is_pinned: true,
  is_private: false,
  is_collapsed: false,
  order: 3,
  goal: 0,
  goal_type: "bogus",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-02T00:00:00.000Z",
  notebook_id: "nb1",
  content_format: "markdown",
  deleted_at: null,
  version: 7,
} as unknown as SupabaseNote;

describe("supabaseToCombi", () => {
  it("maps a row to the app's note shape", () => {
    const n = supabaseToCombi(row);
    expect(n).toMatchObject({
      id: "n1",
      isPinned: true,
      order: 3,
      source: "supabase",
      notebookId: "nb1",
      contentFormat: "markdown",
      deletedAt: null,
      version: 7,
      goal_type: "",
      createdAt: Date.parse("2026-01-01T00:00:00.000Z"),
      updatedAt: Date.parse("2026-01-02T00:00:00.000Z"),
    });
  });

  it("defaults the format to html and the version to 1", () => {
    const n = supabaseToCombi({ ...row, content_format: null, version: undefined } as unknown as SupabaseNote);
    expect(n.contentFormat).toBe("html");
    expect(n.version).toBe(1);
  });

  it("rejects a row without an id", () => {
    expect(() => supabaseToCombi({ ...row, id: "" } as SupabaseNote)).toThrow();
  });

  it("round-trips through combiToSupabase", () => {
    const back = combiToSupabase(supabaseToCombi(row));
    expect(back).toMatchObject({ id: "n1", is_pinned: true, notebook_id: "nb1", content_format: "markdown", version: 7 });
    expect(back.created_at).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("redis conversions", () => {
  it("round-trips a guest note", () => {
    const r = { id: "g1", title: "G", content: "c", pinned: true, order: 2, createdAt: 5, updatedAt: 6, contentFormat: "markdown" as const };
    const n = redisToCombi(r);
    expect(n).toMatchObject({ source: "redis", isPinned: true, version: 1 });
    expect(combiToRedis(n)).toMatchObject(r);
  });
});

describe("helpers", () => {
  it("createNote defaults to markdown, version 1", () => {
    const n = createNote({ id: "x", title: "", content: "" }, "supabase");
    expect(n).toMatchObject({ source: "supabase", contentFormat: "markdown", version: 1, order: 0 });
  });

  it("safeConvertNote reads either naming style and keeps content", () => {
    const n = safeConvertNote({ id: "a", content: 42, is_pinned: true, created_at: "2026-01-01T00:00:00Z" }, "supabase");
    expect(n.content).toBe("42");
    expect(n.isPinned).toBe(true);
    expect(n.createdAt).toBe(Date.parse("2026-01-01T00:00:00Z"));
  });

  it("cloneNote copies", () => {
    const n = createNote({ id: "x", title: "", content: "c" });
    const c = cloneNote(n);
    expect(c).toEqual(n);
    expect(c).not.toBe(n);
  });
});
