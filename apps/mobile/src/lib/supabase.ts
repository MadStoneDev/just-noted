import { createClient, processLock, type Session, type SupabaseClient } from "@supabase/supabase-js";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import KVStore from "expo-sqlite/kv-store";
import { AppState } from "react-native";
import { AccountRegistry } from "./accounts";
import { authDebugFetch } from "./auth-debug-fetch";
import { createEncryptedStorage } from "./encrypted-storage";
import { backend, env } from "./env";

// Key in the Keychain / Keystore, ciphertext in SQLite (PLAN.md §3).
// AFTER_FIRST_UNLOCK so a later background save can still read the session
// while the phone is locked; THIS_DEVICE_ONLY so the key never travels in a
// backup to another device (the ciphertext alone is useless there).
const keychainOpts: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const sessionStorage = createEncryptedStorage({
  keyStore: {
    getItemAsync: (k) => SecureStore.getItemAsync(k, keychainOpts),
    setItemAsync: (k, v) => SecureStore.setItemAsync(k, v, keychainOpts),
    deleteItemAsync: (k) => SecureStore.deleteItemAsync(k, keychainOpts),
  },
  dataStore: {
    getItem: (k) => KVStore.getItem(k),
    setItem: (k, v) => KVStore.setItem(k, v),
    removeItem: (k) => KVStore.removeItem(k),
  },
  randomBytes: (n) => Crypto.getRandomBytes(n),
});

/** The accounts on this phone (per backend, so the local stack never sees production's). */
export const accounts = new AccountRegistry(
  { get: (k) => KVStore.getItemSync(k), set: (k, v) => KVStore.setItemSync(k, v) },
  `${backend.storagePrefix}jn.accounts`,
);

// Dev builds log every Auth request (URL, status, gateway) to Metro.
const debugFetch = __DEV__ ? authDebugFetch((input, init) => fetch(input, init), (line) => console.log(line)) : undefined;

/** Where an account's session is stored (its own key: switching never needs the network). */
export function accountStorageKey(userId: string): string {
  return `${backend.storagePrefix}acct-${userId.toLowerCase()}`;
}

// One Supabase client per account (PLAN.md §4). Each keeps its own session
// under its own storage key, so switching accounts is choosing a client, not
// swapping a session (supabase-js's setSession needs the network; switching
// must work offline, Q5). A queued write is always sent with the token of the
// account whose outbox it is in.
const clients = new Map<string, SupabaseClient>();

export function accountClient(userId: string): SupabaseClient {
  let c = clients.get(userId);
  if (!c) {
    c = createClient(env.supabaseUrl, env.supabaseAnonKey, {
      ...(debugFetch ? { global: { fetch: debugFetch } } : {}),
      auth: {
        storage: sessionStorage,
        storageKey: accountStorageKey(userId),
        // Only the active account refreshes (setActiveClient).
        autoRefreshToken: false,
        persistSession: true,
        detectSessionInUrl: false,
        lock: processLock,
      },
    });
    clients.set(userId, c);
  }
  return c;
}

/**
 * A signed-out client for public reads under RLS (the roadmap for guests).
 * Holds no session.
 */
let publicC: SupabaseClient | null = null;
export function publicClient(): SupabaseClient {
  publicC ??= createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { storageKey: "jn-public", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return publicC;
}

/**
 * For the sign-in screen: a client that holds the new session in memory only.
 * Once the code is verified the session is handed to that account's own
 * client (adoptSession) and this one is dropped. Never signed out: that would
 * end the very session just handed over.
 */
let signInSeq = 0;
export function createSignInClient(): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    ...(debugFetch ? { global: { fetch: debugFetch } } : {}),
    auth: {
      storageKey: `jn-signin-${++signInSeq}`,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/** Store a just-verified session as that account's own (no network). */
export async function adoptSession(session: Session): Promise<void> {
  await sessionStorage.setItem(accountStorageKey(session.user.id), JSON.stringify(session));
  // A client already created for this account (it signed in before) reads its storage again.
  clients.delete(session.user.id);
}

/** The stored session's JSON, without creating a client or touching the network. */
export function storedSession(userId: string): Promise<string | null> {
  return sessionStorage.getItem(accountStorageKey(userId));
}

/** Forget an account's session on this phone (after its sign-out). */
export async function dropSession(userId: string): Promise<void> {
  const c = clients.get(userId);
  c?.auth.stopAutoRefresh();
  clients.delete(userId);
  await sessionStorage.removeItem(accountStorageKey(userId));
}

// Refresh tokens only for the active account, and only while the app is in
// the foreground (the documented RN pattern; the timer can't run reliably in
// the background anyway).
let activeId: string | null = null;
export function setActiveClient(userId: string | null): void {
  if (activeId && activeId !== userId) clients.get(activeId)?.auth.stopAutoRefresh();
  activeId = userId;
  if (userId && AppState.currentState === "active") void accountClient(userId).auth.startAutoRefresh();
}

AppState.addEventListener("change", (state) => {
  if (!activeId) return;
  const c = accountClient(activeId);
  if (state === "active") void c.auth.startAutoRefresh();
  else void c.auth.stopAutoRefresh();
});

/**
 * Builds before multi-account kept one session under supabase-js's default
 * key. Move it to its account's own key (no network) and register the
 * account, once.
 */
export async function migrateLegacySession(): Promise<void> {
  const legacyKey = `sb-${new URL(env.supabaseUrl).hostname.split(".")[0]}-auth-token`;
  const raw = await sessionStorage.getItem(legacyKey).catch(() => null);
  if (!raw) return;
  try {
    const s = JSON.parse(raw) as { user?: { id?: string; email?: string } };
    const id = s.user?.id;
    if (id && /^[0-9a-f-]{36}$/i.test(id)) {
      if (!(await storedSession(id))) await sessionStorage.setItem(accountStorageKey(id), raw);
      if (!accounts.get(id)) accounts.add(id, s.user?.email ?? "");
    }
  } catch {
    // unreadable: dropped below, as supabase-js would have
  }
  await sessionStorage.removeItem(legacyKey);
}

// Dev builds: one Auth health check at launch, so Metro shows straight away
// which Auth server this build really reaches.
if (__DEV__ && debugFetch) {
  void debugFetch(`${env.supabaseUrl}/auth/v1/health`, { headers: { apikey: env.supabaseAnonKey } }).catch(() => {});
}
