import { createClient, processLock } from "@supabase/supabase-js";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import KVStore from "expo-sqlite/kv-store";
import { AppState } from "react-native";
import { createEncryptedStorage } from "./encrypted-storage";
import { env } from "./env";

// Key in the Keychain / Keystore, ciphertext in SQLite (PLAN.md §3).
// AFTER_FIRST_UNLOCK so a later background save can still read the session
// while the phone is locked; THIS_DEVICE_ONLY so the key never travels in a
// backup to another device (the ciphertext alone is useless there).
const keychainOpts: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const sessionStorage = createEncryptedStorage({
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

export const supabase = createClient(env.supabaseUrl, env.supabaseAnonKey, {
  auth: {
    storage: sessionStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    lock: processLock,
  },
});

// Refresh tokens only while the app is in the foreground (the documented RN
// pattern; the refresh timer can't run reliably in the background anyway).
AppState.addEventListener("change", (state) => {
  if (state === "active") supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
