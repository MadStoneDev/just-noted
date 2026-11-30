// This device's guest id and its secret (PLAN.md §4 "Guests", Q7, Q9).
//
// Both live in SecureStore (Keychain / Android Keystore). On iOS the Keychain
// survives deleting the app, so a reinstalled iOS app gets its guest notes
// back; on Android it doesn't (Q7: keep that difference).
//
// The secret goes with every /api/v1/guest request: the server accepts the id
// only with a secret it knows (the first one claims a new id). Recovering with
// the recovery key adds this device's secret to the recovered id, and this
// device then switches to that id (adoptGuestId).
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { backend } from "@/lib/env";

// Per backend: the local stack's guest id never claims or reuses production's.
// (SecureStore keys allow [A-Za-z0-9._-].)
const ID_KEY = `jn.${backend.storagePrefix}guest.id`;
const SECRET_KEY = `jn.${backend.storagePrefix}guest.secret`;
const opts: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

export interface GuestIdentity {
  guestId: string;
  secret: string;
}

let cached: Promise<GuestIdentity> | null = null;

function base64url(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 6) {
      out += alphabet[(value >>> (bits - 6)) & 63];
      bits -= 6;
    }
  }
  if (bits > 0) out += alphabet[(value << (6 - bits)) & 63];
  return out;
}

async function load(): Promise<GuestIdentity> {
  let guestId = await SecureStore.getItemAsync(ID_KEY, opts);
  let secret = await SecureStore.getItemAsync(SECRET_KEY, opts);
  if (!secret) {
    secret = base64url(Crypto.getRandomBytes(32));
    await SecureStore.setItemAsync(SECRET_KEY, secret, opts);
  }
  if (!guestId) {
    guestId = Crypto.randomUUID();
    await SecureStore.setItemAsync(ID_KEY, guestId, opts);
  }
  return { guestId, secret };
}

export function guestIdentity(): Promise<GuestIdentity> {
  if (!cached) cached = load().catch((e) => {
    cached = null;
    throw e;
  });
  return cached;
}

/** After a recovery: this device uses the recovered guest id from now on. */
export async function adoptGuestId(guestId: string): Promise<void> {
  await SecureStore.setItemAsync(ID_KEY, guestId, opts);
  cached = null;
}
