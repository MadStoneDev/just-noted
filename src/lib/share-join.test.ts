import { describe, expect, it } from "vitest";
import { joinViaEditLink } from "./share-join";

type Row = Record<string, any>;
function fakeDb(readers: Row[], authors: Row[] = [{ id: "u2", username: "bea" }]) {
  const tables: Record<string, Row[]> = { shared_notes_readers: readers.map((r) => ({ ...r })), authors };
  let n = 0;
  const from = (table: string) => {
    const filters: [string, any][] = [];
    let inFilter: [string, any[]] | null = null;
    let mode: "select" | "delete" = "select";
    const match = (r: Row) => filters.every(([c, v]) => r[c] === v) && (!inFilter || inFilter[1].includes(r[inFilter[0]]));
    const b: any = {
      select: () => b,
      eq: (c: string, v: any) => (filters.push([c, v]), b),
      in: (c: string, v: any[]) => ((inFilter = [c, v]), b),
      order: () => b,
      maybeSingle: async () => ({ data: tables[table].find(match) ?? null }),
      delete: () => ((mode = "delete"), b),
      insert: async (row: Row) => {
        tables[table].push({ id: `r${++n}`, created_at: `2026-12-03T00:00:0${n}Z`, ...row });
        return { error: null };
      },
      then: (resolve: (v: any) => void) => {
        if (mode === "delete") {
          tables[table] = tables[table].filter((r) => !match(r));
          return resolve({ error: null });
        }
        resolve({ data: tables[table].filter(match) });
      },
    };
    return b;
  };
  return { svc: { from }, tables };
}

const base = { shareId: "s1", userId: "u2", ownerId: "u1", linkPermission: "edit", allowance: { canCollaborate: true, maxCollaborators: -1 } };

describe("joining through a Can edit link", () => {
  it("a signed-in visitor not on the list is added as an editor, once", async () => {
    const { svc, tables } = fakeDb([{ id: "a", shared_note: "s1", reader_id: "u3", role: "view" }]);
    expect(await joinViaEditLink(svc, base)).toBe("joined");
    expect(tables.shared_notes_readers.filter((r) => r.reader_id === "u2")).toEqual([
      expect.objectContaining({ shared_note: "s1", reader_id: "u2", reader_username: "bea", role: "edit" }),
    ]);
    expect(await joinViaEditLink(svc, base)).toBe("already");
    expect(tables.shared_notes_readers.filter((r) => r.reader_id === "u2")).toHaveLength(1);
  });

  it("never for anonymous visitors, view links, the owner, or an owner without a collaboration plan", async () => {
    const { svc, tables } = fakeDb([]);
    expect(await joinViaEditLink(svc, { ...base, userId: null })).toBe("not-eligible");
    expect(await joinViaEditLink(svc, { ...base, linkPermission: "view" })).toBe("not-eligible");
    expect(await joinViaEditLink(svc, { ...base, userId: "u1" })).toBe("not-eligible");
    expect(await joinViaEditLink(svc, { ...base, allowance: { canCollaborate: false, maxCollaborators: 0 } })).toBe("not-eligible");
    expect(tables.shared_notes_readers).toEqual([]);
  });

  it("the owner's editor cap applies, as when they add someone", async () => {
    const { svc, tables } = fakeDb([{ id: "a", shared_note: "s1", reader_id: "u3", role: "edit" }]);
    expect(await joinViaEditLink(svc, { ...base, allowance: { canCollaborate: true, maxCollaborators: 1 } })).toBe("at-cap");
    expect(tables.shared_notes_readers).toHaveLength(1);
  });

  it("two opens at once leave one row", async () => {
    const { svc, tables } = fakeDb([]);
    const [a, b] = await Promise.all([joinViaEditLink(svc, base), joinViaEditLink(svc, base)]);
    expect([a, b].filter((r) => r === "joined").length).toBeGreaterThanOrEqual(1);
    expect(tables.shared_notes_readers.filter((r) => r.reader_id === "u2")).toHaveLength(1);
  });
});
