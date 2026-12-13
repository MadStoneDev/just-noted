import { describe, it, expect } from "vitest";
import { collabIdentity, type IdentityClient } from "./collab-identity";
import { colorForUser } from "@justnoted/core/collab-people";

function client(userId: string | null, usernames: Record<string, string | null>): IdentityClient & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from: () => ({
      select: () => ({
        eq: (_c, id) => {
          asked.push(id);
          return { maybeSingle: async () => ({ data: id in usernames ? { username: usernames[id] } : null }) };
        },
      }),
    }),
  };
}

describe("collabIdentity", () => {
  it("names and colours the signed-in account, not any other id", async () => {
    const c = client("acct-1", { "acct-1": "samrivera", "device-xyz": null });
    const me = await collabIdentity(c);
    expect(me).toEqual({ id: "acct-1", name: "samrivera", color: colorForUser("acct-1") });
    expect(c.asked).toEqual(["acct-1"]);
  });

  it("falls back to Someone only when the account has no username, keeping its colour", async () => {
    expect(await collabIdentity(client("acct-2", { "acct-2": null }))).toEqual({ id: "acct-2", name: "Someone", color: colorForUser("acct-2") });
  });

  it("is null when signed out", async () => {
    expect(await collabIdentity(client(null, {}))).toBeNull();
  });
});
