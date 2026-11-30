// One SQLite file per space (PLAN.md §3): guest.db, acct-<user id>.db. The
// account's file stays on disk, unopened, while another account or nobody is
// signed in: its unsynced edits are parked there until that account is back.
import * as Crypto from "expo-crypto";
import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite";
import { backend } from "@/lib/env";
import { SpaceStore, type SqlDb } from "./space-store";

const open = new Map<string, SQLiteDatabase>();

// Each backend's files are separate (local-guest.db … for the local stack),
// so a local-stack session never touches production data on the phone.
function db(base: string): SqlDb {
  const name = `${backend.storagePrefix}${base}`;
  let d = open.get(name);
  if (!d) {
    d = openDatabaseSync(name);
    open.set(name, d);
  }
  return d as unknown as SqlDb;
}

/**
 * Local notes: on this device only (PLAN.md §4, standalone). Still the
 * "guest.db" file, so notes made before the standalone change carry over.
 */
export function localStore(): SpaceStore {
  return new SpaceStore(db("guest.db"), "redis", null, () => Crypto.randomUUID(), true);
}

export function accountStore(userId: string): SpaceStore {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("bad account id");
  return new SpaceStore(db(`acct-${userId.toLowerCase()}.db`), "supabase", userId, () => Crypto.randomUUID());
}
