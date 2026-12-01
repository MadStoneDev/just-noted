import { describe, expect, it } from "vitest";
import { tokenFor } from "../sync/token-guard";
import { AccountRegistry, MAX_ACCOUNTS, canSwitchOffline, sessionExpiresAt } from "./accounts";

function registry() {
  const m = new Map<string, string>();
  let t = 0;
  return new AccountRegistry({ get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }, "k", () => ++t);
}

describe("AccountRegistry", () => {
  it("adds up to five accounts, the newest active; a sixth is refused", () => {
    const r = registry();
    for (let i = 1; i <= MAX_ACCOUNTS; i++) expect(r.add(`id${i}`, `u${i}@x`).ok).toBe(true);
    expect(r.state().activeId).toBe(`id${MAX_ACCOUNTS}`);
    const sixth = r.add("id6", "u6@x");
    expect(sixth.ok).toBe(false);
    expect(r.state().accounts).toHaveLength(MAX_ACCOUNTS);
    // Signing in again to one already on the phone is fine (and makes it active).
    expect(r.add("id2", "u2@x").ok).toBe(true);
    expect(r.state().activeId).toBe("id2");
  });

  it("switching only changes the active account", () => {
    const r = registry();
    r.add("a", "a@x");
    r.add("b", "b@x");
    expect(r.setActive("a")).toBe(true);
    expect(r.state()).toMatchObject({ activeId: "a", accounts: [{ id: "a" }, { id: "b" }] });
    expect(r.setActive("nope")).toBe(false);
  });

  it("signing out parks the account (its notes stay); the next account becomes active; signing in again unparks it", () => {
    const r = registry();
    r.add("a", "a@x");
    r.add("b", "b@x");
    const s = r.signedOut("b");
    expect(s.accounts.map((x) => x.id)).toEqual(["a"]);
    expect(s.activeId).toBe("a");
    expect(s.parked).toMatchObject([{ id: "b", email: "b@x" }]);
    r.add("b", "b@x");
    expect(r.state().parked).toEqual([]);
    expect(r.state().activeId).toBe("b");
  });

  it("signing out the last account leaves nobody active; discarding parked notes is explicit", () => {
    const r = registry();
    r.add("a", "a@x");
    expect(r.signedOut("a").activeId).toBeNull();
    expect(r.state().parked).toHaveLength(1);
    r.forgetParked("a");
    expect(r.state().parked).toEqual([]);
  });

  it("a corrupt store reads as empty", () => {
    const r = new AccountRegistry({ get: () => "{nope", set: () => {} });
    expect(r.state()).toEqual({ accounts: [], activeId: null, parked: [] });
  });
});

describe("offline switching (Q5)", () => {
  it("allowed while the target's access token is valid; refused when it would need a refresh", () => {
    const now = 1_000_000_000_000;
    expect(canSwitchOffline(now / 1000 + 3600, now)).toBe(true);
    expect(canSwitchOffline(now / 1000 + 30, now)).toBe(false); // inside the margin
    expect(canSwitchOffline(now / 1000 - 1, now)).toBe(false);
    expect(canSwitchOffline(null, now)).toBe(false);
    expect(sessionExpiresAt(JSON.stringify({ expires_at: 123 }))).toBe(123);
    expect(sessionExpiresAt("garbage")).toBeNull();
  });
});

describe("token guard", () => {
  it("only the account's own token is ever used for its outbox", () => {
    expect(tokenFor("a", { access_token: "tok-a", user: { id: "a" } })).toBe("tok-a");
    expect(tokenFor("a", { access_token: "tok-b", user: { id: "b" } })).toBeNull();
    expect(tokenFor("a", null)).toBeNull();
  });
});
