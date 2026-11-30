import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/redis", () => ({ redis: {} }));

import { authenticateGuest, grantGuestSecret, hashSecret, type SecretStore } from "./guest-auth";

function memStore(): SecretStore & { sets: Map<string, Set<string>> } {
  const sets = new Map<string, Set<string>>();
  return {
    sets,
    members: async (k) => [...(sets.get(k) ?? [])],
    add: async (k, m) => {
      if (!sets.has(k)) sets.set(k, new Set());
      sets.get(k)!.add(m);
    },
    claim: async (k, m) => {
      if (sets.has(k)) return false;
      sets.set(k, new Set([m]));
      return true;
    },
  };
}

const ID = "3f2b8c1e-7a4d-4e3b-9c2a-1b2c3d4e5f60";
const SECRET_A = "a".repeat(43);
const SECRET_B = "b".repeat(43);

describe("authenticateGuest", () => {
  it("rejects malformed ids and secrets without touching the store", async () => {
    const s = memStore();
    expect(await authenticateGuest("not-a-uuid", SECRET_A, s)).toMatchObject({ ok: false, status: 400 });
    expect(await authenticateGuest(ID, "short", s)).toMatchObject({ ok: false, status: 400 });
    expect(s.sets.size).toBe(0);
  });

  it("the first secret claims an id; afterwards only that secret works", async () => {
    const s = memStore();
    expect(await authenticateGuest(ID, SECRET_A, s)).toEqual({ ok: true, claimed: true });
    expect(await authenticateGuest(ID, SECRET_A, s)).toEqual({ ok: true, claimed: false });
    expect(await authenticateGuest(ID, SECRET_B, s)).toMatchObject({ ok: false, status: 401 });
  });

  it("stores only a hash of the secret", async () => {
    const s = memStore();
    await authenticateGuest(ID, SECRET_A, s);
    const stored = [...s.sets.values()][0];
    expect([...stored]).toEqual([hashSecret(SECRET_A)]);
    expect([...stored][0]).not.toContain("aaaa");
  });

  it("a granted secret (recovery) works alongside the first one", async () => {
    const s = memStore();
    await authenticateGuest(ID, SECRET_A, s);
    await grantGuestSecret(ID, SECRET_B, s);
    expect(await authenticateGuest(ID, SECRET_B, s)).toMatchObject({ ok: true });
    expect(await authenticateGuest(ID, SECRET_A, s)).toMatchObject({ ok: true });
  });

  it("losing a claim race to another secret is refused", async () => {
    const s = memStore();
    // Both requests read an empty set; B's claim lands first.
    const racing: SecretStore = { ...s, members: async () => [], claim: async () => false };
    await s.claim(`guest_secret:${ID}`, hashSecret(SECRET_B));
    const r = await authenticateGuest(ID, SECRET_A, { ...racing, members: s.members.bind(s) as never });
    expect(r).toMatchObject({ ok: false, status: 401 });
  });

  it("fails closed when the store is down", async () => {
    const down: SecretStore = {
      members: async () => {
        throw new Error("valkey down");
      },
      add: async () => {},
      claim: async () => true,
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await authenticateGuest(ID, SECRET_A, down)).toMatchObject({ ok: false, status: 503 });
  });
});
