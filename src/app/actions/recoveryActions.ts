"use server";

// Bodies in lib/guest-recovery.ts, shared with the mobile API (/api/v1/guest).
import { headers } from "next/headers";
import * as recovery from "@/lib/guest-recovery";

/** Whether this device already has a recovery key (only the hash is stored, so
 *  we can never re-show an existing key — the UI offers Regenerate instead). */
export async function getRecoveryStatus(anonId: string): Promise<{ exists: boolean }> {
  return recovery.getRecoveryStatus(anonId);
}

/** Create (or regenerate) the recovery key. Returns the plaintext ONCE; only a
 *  hash is stored. Regenerating invalidates the previous key's hash. */
export async function createRecoveryKey(
  anonId: string,
): Promise<{ success: boolean; key?: string; error?: string }> {
  return recovery.createRecoveryKey(anonId);
}

/** Look up the anon id for a recovery key. Rate-limited per IP. Returns the anon
 *  id ONLY on a valid match (the authorized transfer); a generic error otherwise. */
export async function recoverWithKey(
  inputKey: string,
): Promise<{ success: boolean; anonId?: string; error?: string }> {
  let ip = "unknown";
  try {
    const hdrs = await headers();
    ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() || hdrs.get("x-real-ip")?.trim() || "unknown";
  } catch {
    // no request context: rate-limit under "unknown"
  }
  return recovery.recoverWithKey(inputKey, ip);
}

/** Merge this browser's device notes into the recovered account, then discard
 *  the old device key. Called only after the user confirms. Note id collisions
 *  (astronomically unlikely) are reassigned so nothing is dropped. */
export async function mergeDeviceNotes(
  fromAnonId: string,
  toAnonId: string,
): Promise<{ success: boolean; moved?: number; error?: string }> {
  return recovery.mergeDeviceNotes(fromAnonId, toAnonId);
}
