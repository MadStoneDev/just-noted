// Guest device secrets for the mobile API (PLAN.md Q9).
//
// A guest id is effectively a password: anyone who has it can read that
// guest's notes. Over /api/v1/guest/* the id alone is not enough; the request
// also carries a per-device secret, and the server keeps the SHA-256 of every
// secret allowed for that id (a set: the phone, and later the web once it
// sends one too).
//
//  - First use of an id that has no secret yet claims it: the secret is added.
//    A brand-new phone guest id is a random UUID nobody else knows, so this is
//    the device registering itself. (An existing web guest id has no secret
//    either; anyone holding it can already read it through the web's server
//    actions, so claiming it here exposes nothing new. The web half of Q9,
//    sending a secret from the browser and refusing id-only requests, is the
//    remaining step.)
//  - Afterwards only a known secret is accepted.
//  - Recovering with the recovery key adds the recovering device's secret to
//    the recovered id (guest-recovery + /api/v1/guest/recover).
//
// Ids and secrets travel in headers, never in a URL, so they stay out of logs.

import { createHash } from "crypto";
import { redis } from "@/lib/redis";

export const GUEST_ID_HEADER = "x-guest-id";
export const GUEST_SECRET_HEADER = "x-guest-secret";

const SECRET_PREFIX = "guest_secret:"; // guest_secret:{guestId} -> set of sha256(secret)
const GUEST_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 32+ url-safe characters: the app sends 43 (32 random bytes, base64url).
const SECRET_RE = /^[A-Za-z0-9_-]{32,128}$/;

export interface SecretStore {
  members(key: string): Promise<string[]>;
  add(key: string, member: string): Promise<void>;
  /** Add only if the set is empty; true if added. Atomic. */
  claim(key: string, member: string): Promise<boolean>;
}

// SADD only when the set doesn't exist yet: a Lua script, so two first
// requests racing can't both claim the id with different secrets.
const CLAIM_SCRIPT = `if redis.call('EXISTS', KEYS[1]) == 0 then redis.call('SADD', KEYS[1], ARGV[1]) return 1 end return 0`;

export const redisSecretStore: SecretStore = {
  members: (key) => redis.smembers(key),
  add: async (key, member) => {
    await redis.sadd(key, member);
  },
  claim: async (key, member) => (await redis.eval(CLAIM_SCRIPT, 1, key, member)) === 1,
};

export function isGuestId(v: unknown): v is string {
  return typeof v === "string" && GUEST_ID_RE.test(v);
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export type GuestAuth = { ok: true; claimed: boolean } | { ok: false; status: 400 | 401 | 503; error: string };

/** Check (or, for an id with no secret yet, claim) a guest id + device secret. */
export async function authenticateGuest(
  guestId: string,
  secret: string,
  store: SecretStore = redisSecretStore,
): Promise<GuestAuth> {
  if (!isGuestId(guestId)) return { ok: false, status: 400, error: "Invalid guest id" };
  if (!SECRET_RE.test(secret)) return { ok: false, status: 400, error: "Invalid guest secret" };
  const key = `${SECRET_PREFIX}${guestId.toLowerCase()}`;
  const h = hashSecret(secret);
  try {
    const known = await store.members(key);
    if (known.includes(h)) return { ok: true, claimed: false };
    if (known.length === 0 && (await store.claim(key, h))) return { ok: true, claimed: true };
    // Lost a claim race to another secret, or a different device's id.
    if (known.length === 0 && (await store.members(key)).includes(h)) return { ok: true, claimed: false };
    return { ok: false, status: 401, error: "Guest not authorised" };
  } catch (e) {
    console.error("[guest-auth] secret check failed:", e);
    // Fail closed: the secret is the only thing standing between a guessed id
    // and its notes.
    return { ok: false, status: 503, error: "Guest notes are unavailable right now" };
  }
}

/** Allow `secret` for `guestId` too (after a successful recovery-key check). */
export async function grantGuestSecret(
  guestId: string,
  secret: string,
  store: SecretStore = redisSecretStore,
): Promise<void> {
  if (!isGuestId(guestId) || !SECRET_RE.test(secret)) throw new Error("Invalid guest id or secret");
  await store.add(`${SECRET_PREFIX}${guestId.toLowerCase()}`, hashSecret(secret));
}
