import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/redis", () => ({ redis: {} }));

import { moveGuestNotesToAccount, type GuestStore } from "./guest-move";
import type { RedisNote } from "@/types/combined-notes";

const U = "11111111-1111-4111-8111-111111111111";
const G = "22222222-2222-4222-8222-222222222222";
const N1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const N2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const N3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";

function guestStore(notes: RedisNote[]): GuestStore & { notes: Map<string, RedisNote> } {
  const m = new Map(notes.map((n) => [n.id, n]));
  return {
    notes: m,
    readAll: async () => [...m.values()],
    remove: async (_g, id) => m.delete(id),
  };
}

// notes rows visible to the caller (RLS) plus rows owned by someone else.
function fakeDb(opts: { mine?: string[]; others?: string[] } = {}) {
  const rows = new Map<string, { id: string; author: string }>();
  for (const id of opts.mine ?? []) rows.set(id, { id, author: U });
  for (const id of opts.others ?? []) rows.set(id, { id, author: "someone-else" });
  const versions: unknown[] = [];
  const from = (table: string) => {
    if (table === "note_versions") {
      return { insert: async (v: unknown) => (versions.push(v), { error: null }) };
    }
    return {
      select: () => ({
        eq: (_c: string, author: string) => ({
          in: async (_c2: string, ids: string[]) => ({
            data: ids.filter((id) => rows.get(id)?.author === author).map((id) => ({ id })),
            error: null,
          }),
        }),
      }),
      insert: async (row: { id: string; author: string }) => {
        if (rows.has(row.id)) return { error: { code: "23505", message: "duplicate" } };
        rows.set(row.id, { id: row.id, author: row.author });
        return { error: null };
      },
    };
  };
  return { db: { supabase: { from } as never, userId: U }, rows, versions };
}

const gnote = (id: string, over: Partial<RedisNote> = {}): RedisNote => ({
  id,
  title: `T ${id.slice(-1)}`,
  content: `body ${id.slice(-1)}`,
  version: 3,
  contentFormat: "markdown",
  ...over,
});

describe("moveGuestNotesToAccount", () => {
  it("inserts with the same ids under the caller, then removes the guest copies", async () => {
    const store = guestStore([gnote(N1), gnote(N2), gnote(N3)]);
    const { db, rows, versions } = fakeDb();
    const r = await moveGuestNotesToAccount(db, G, [N1, N2], store);
    expect(r).toEqual({ success: true, moved: [N1, N2], failed: [] });
    expect(rows.get(N1)?.author).toBe(U);
    expect([...store.notes.keys()]).toEqual([N3]);
    expect(versions).toHaveLength(2);
  });

  it("is idempotent: a note already in the account counts as moved and loses its guest copy", async () => {
    const store = guestStore([gnote(N1)]);
    const { db } = fakeDb({ mine: [N1] });
    const r = await moveGuestNotesToAccount(db, G, [N1], store);
    expect(r).toEqual({ success: true, moved: [N1], failed: [] });
    expect(store.notes.size).toBe(0);
  });

  it("never deletes a guest note whose insert failed", async () => {
    const store = guestStore([gnote(N1), gnote(N2)]);
    const { db } = fakeDb({ others: [N2] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await moveGuestNotesToAccount(db, G, [N1, N2], store);
    expect(r.moved).toEqual([N1]);
    expect(r.failed).toEqual([N2]);
    expect(r.success).toBe(false);
    expect(store.notes.has(N2)).toBe(true);
  });

  it("reports ids that aren't guest notes as failed", async () => {
    const r = await moveGuestNotesToAccount(fakeDb().db, G, [N1], guestStore([]));
    expect(r).toEqual({ success: false, moved: [], failed: [N1] });
  });
});
