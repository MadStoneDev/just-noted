// A link save keeps the link's password unless it's changed (sharing.ts,
// "share" without a person). It used to default `password` to null, so any
// link save without a newly typed password (changing the access level, the
// expiry, "Hide my name") silently removed it.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ updates: [] as Record<string, unknown>[] }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void fn }));
vi.mock("@/lib/redis", () => ({ redis: {} }));
vi.mock("@/utils/notifications/create", () => ({ notifyShareAdded: vi.fn(), notifyNoteEdited: vi.fn() }));
vi.mock("@/lib/collab-lifecycle", () => ({ dropCollabDocIfNotCollaborative: vi.fn(async () => {}), touchCollabDoc: vi.fn(async () => {}) }));
vi.mock("@/lib/subscription", () => ({
  getCollabAllowance: vi.fn(async () => ({ canCollaborate: true, maxCollaborators: -1 })),
  ownerCanCollaborate: vi.fn(async () => true),
  resolvePlanTier: vi.fn(),
  getLimits: vi.fn(),
}));
vi.mock("@/utils/supabase/server", () => {
  const chain = (table: string) => {
    let patch: Record<string, unknown> | null = null;
    const b: any = {
      select: () => b,
      eq: () => b,
      single: async () => ({ data: table === "notes" ? { id: "n1" } : null, error: null }),
      update: (v: Record<string, unknown>) => ((patch = v), b),
      then: (resolve: (v: unknown) => void) => {
        if (patch) {
          db.updates.push(patch);
          return resolve({ data: null, error: null });
        }
        // The existing share.
        resolve({ data: table === "shared_notes" ? [{ id: "s1", shortcode: "abc123XY" }] : [], error: null });
      },
    };
    return b;
  };
  const client = { auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, from: chain };
  return { createClient: async () => client, createServiceRoleClient: () => client };
});

import { sharingOperation } from "./sharing";

const save = (extra: Record<string, unknown>) =>
  sharingOperation({ operation: "share", noteId: "n1", isPublic: true, linkPermission: "view", currentUserId: "u1", storage: "supabase", ...extra } as never);

beforeEach(() => {
  db.updates = [];
});

describe("link password on a link save", () => {
  it("is kept when no password is given", async () => {
    expect(await save({ expiresAt: null })).toMatchObject({ success: true });
    expect(db.updates).toHaveLength(1);
    expect("password_hash" in db.updates[0]).toBe(false);
  });

  it("is removed with null or an empty string, and set with text", async () => {
    await save({ password: null });
    await save({ password: "" });
    await save({ password: "hunter2" });
    expect(db.updates[0].password_hash).toBeNull();
    expect(db.updates[1].password_hash).toBeNull();
    expect(typeof db.updates[2].password_hash).toBe("string");
    expect(db.updates[2].password_hash).not.toBe("hunter2");
  });
});
