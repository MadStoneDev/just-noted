// Session storage for supabase-js, per docs/mobile/PLAN.md §3: the encryption
// key lives in the OS keystore (expo-secure-store: Keychain / Android
// Keystore), the session ciphertext lives in SQLite. SecureStore can reject
// values over ~2 KB and a Supabase session can be larger, so only the 32-byte
// key goes there.
//
// AES-256-GCM, a fresh random 96-bit nonce per write, and the storage key as
// associated data (a ciphertext copied to another key won't decrypt).
//
// Pure: the key store, data store and random source are injected, so this file
// runs under Vitest without native modules.

import { gcm } from "@noble/ciphers/aes.js";
import { bytesToHex, hexToBytes } from "@noble/ciphers/utils.js";

export interface KeyStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface DataStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export interface EncryptedStorageDeps {
  keyStore: KeyStore;
  dataStore: DataStore;
  randomBytes: (length: number) => Uint8Array;
  /** Namespace for both stores' keys. */
  prefix?: string;
}

/** The async storage shape supabase-js accepts as `auth.storage`. */
export interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const VERSION = "v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

const encoder = new TextEncoder();

// TextDecoder isn't guaranteed on every Hermes version; this throws on invalid
// UTF-8, which is what we want (it lands in the "corrupt" branch).
function utf8Decode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += "%" + b.toString(16).padStart(2, "0");
  return decodeURIComponent(s);
}

/** SecureStore keys may only contain letters, digits, ".", "-" and "_". */
export function secureStoreKeyName(prefix: string, key: string): string {
  return `${prefix}.k.${key.replace(/[^A-Za-z0-9._-]/g, "_")}`;
}

export function createEncryptedStorage(deps: EncryptedStorageDeps): AsyncStorageLike {
  const prefix = deps.prefix ?? "jn";
  const keyName = (k: string) => secureStoreKeyName(prefix, k);
  const dataName = (k: string) => `${prefix}.d.${k}`;

  async function removeItem(k: string): Promise<void> {
    await deps.dataStore.removeItem(dataName(k));
    await deps.keyStore.deleteItemAsync(keyName(k));
  }

  async function getItem(k: string): Promise<string | null> {
    const blob = await deps.dataStore.getItem(dataName(k));
    if (!blob) return null;
    const keyHex = await deps.keyStore.getItemAsync(keyName(k));
    if (!keyHex) {
      // Ciphertext without its key (keystore wiped, or restored onto another
      // device from a backup): unreadable, so drop it.
      await deps.dataStore.removeItem(dataName(k));
      return null;
    }
    try {
      const [version, nonceHex, ctHex] = blob.split(":");
      if (version !== VERSION || !nonceHex || !ctHex) throw new Error("bad format");
      const plain = gcm(hexToBytes(keyHex), hexToBytes(nonceHex), encoder.encode(k)).decrypt(
        hexToBytes(ctHex),
      );
      return utf8Decode(plain);
    } catch {
      // Tampered or corrupt: treat as signed out rather than crash on launch.
      await removeItem(k);
      return null;
    }
  }

  async function setItem(k: string, value: string): Promise<void> {
    // Keep one key per item. Writing a new key and a new ciphertext is two
    // separate writes, and a crash between them would leave the session
    // unreadable; reusing the key with a random nonce avoids that window.
    let keyHex = await deps.keyStore.getItemAsync(keyName(k));
    if (!keyHex || keyHex.length !== KEY_BYTES * 2) {
      keyHex = bytesToHex(deps.randomBytes(KEY_BYTES));
      await deps.keyStore.setItemAsync(keyName(k), keyHex);
    }
    const nonce = deps.randomBytes(NONCE_BYTES);
    const ct = gcm(hexToBytes(keyHex), nonce, encoder.encode(k)).encrypt(encoder.encode(value));
    await deps.dataStore.setItem(dataName(k), `${VERSION}:${bytesToHex(nonce)}:${bytesToHex(ct)}`);
  }

  return { getItem, setItem, removeItem };
}
