import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createEncryptedStorage, secureStoreKeyName, type DataStore, type KeyStore } from "./encrypted-storage";

function memKeyStore(): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItemAsync: async (k) => map.get(k) ?? null,
    setItemAsync: async (k, v) => void map.set(k, v),
    deleteItemAsync: async (k) => void map.delete(k),
  };
}

function memDataStore(): DataStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => void map.set(k, v),
    removeItem: async (k) => void map.delete(k),
  };
}

function setup() {
  const keyStore = memKeyStore();
  const dataStore = memDataStore();
  const storage = createEncryptedStorage({
    keyStore,
    dataStore,
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
  });
  return { keyStore, dataStore, storage };
}

const KEY = "sb-abcdefgh-auth-token";
// A real session is a few KB of JSON; make sure that round-trips (SecureStore
// alone can reject values that size).
const SESSION = JSON.stringify({
  access_token: "a".repeat(1400),
  refresh_token: "r".repeat(40),
  user: { id: "u1", email: "ü@example.com", note: "emoji 📝 and non-ASCII ✓" },
  pad: "x".repeat(3000),
});

describe("encrypted session storage", () => {
  it("round-trips a large value", async () => {
    const { storage } = setup();
    await storage.setItem(KEY, SESSION);
    expect(await storage.getItem(KEY)).toBe(SESSION);
  });

  it("keeps only the 32-byte key in the key store, and no plaintext in the data store", async () => {
    const { storage, keyStore, dataStore } = setup();
    await storage.setItem(KEY, SESSION);
    const keys = [...keyStore.map.values()];
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    const blob = [...dataStore.map.values()][0];
    expect(blob.startsWith("v1:")).toBe(true);
    expect(blob).not.toContain("access_token");
    expect(blob).not.toContain("example.com");
  });

  it("uses a fresh nonce on every write and reuses the key", async () => {
    const { storage, keyStore, dataStore } = setup();
    await storage.setItem(KEY, "same");
    const first = [...dataStore.map.values()][0];
    const key1 = [...keyStore.map.values()][0];
    await storage.setItem(KEY, "same");
    const second = [...dataStore.map.values()][0];
    expect(second).not.toBe(first);
    expect([...keyStore.map.values()][0]).toBe(key1);
    expect(await storage.getItem(KEY)).toBe("same");
  });

  it("returns null for a missing item", async () => {
    const { storage } = setup();
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it("drops ciphertext whose key is gone", async () => {
    const { storage, keyStore, dataStore } = setup();
    await storage.setItem(KEY, SESSION);
    keyStore.map.clear();
    expect(await storage.getItem(KEY)).toBeNull();
    expect(dataStore.map.size).toBe(0);
  });

  it("treats tampered ciphertext as signed out and clears both halves", async () => {
    const { storage, keyStore, dataStore } = setup();
    await storage.setItem(KEY, SESSION);
    const [k, blob] = [...dataStore.map.entries()][0];
    const last = blob.slice(-1) === "0" ? "1" : "0";
    dataStore.map.set(k, blob.slice(0, -1) + last);
    expect(await storage.getItem(KEY)).toBeNull();
    expect(dataStore.map.size).toBe(0);
    expect(keyStore.map.size).toBe(0);
  });

  it("won't decrypt a ciphertext moved to another storage key", async () => {
    const { storage, keyStore, dataStore } = setup();
    await storage.setItem("a", "secret");
    await storage.setItem("b", "other");
    // Copy a's ciphertext and key under b's names.
    dataStore.map.set("jn.d.b", dataStore.map.get("jn.d.a")!);
    keyStore.map.set(secureStoreKeyName("jn", "b"), keyStore.map.get(secureStoreKeyName("jn", "a"))!);
    expect(await storage.getItem("b")).toBeNull();
  });

  it("rejects an unknown format version", async () => {
    const { storage, dataStore } = setup();
    await storage.setItem(KEY, "x");
    const [k, blob] = [...dataStore.map.entries()][0];
    dataStore.map.set(k, blob.replace(/^v1:/, "v9:"));
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it("removeItem clears the key and the ciphertext", async () => {
    const { storage, keyStore, dataStore } = setup();
    await storage.setItem(KEY, SESSION);
    await storage.removeItem(KEY);
    expect(keyStore.map.size).toBe(0);
    expect(dataStore.map.size).toBe(0);
    expect(await storage.getItem(KEY)).toBeNull();
  });

  it("makes SecureStore-safe key names", () => {
    expect(secureStoreKeyName("jn", "sb-x-auth-token")).toBe("jn.k.sb-x-auth-token");
    expect(secureStoreKeyName("jn", "a b/c:d")).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});
