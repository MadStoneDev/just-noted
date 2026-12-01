// Signing out and switching accounts without losing anything (PLAN.md §3
// "Safe sign-out", §4 "Account switching"). Pure orchestration over the
// editor's flush and the account's engine, so it's tested; the screens show
// what it decides.
//
// Sign-out (chosen by the user):
//   1. the editor is flushed (its last keystrokes reach SQLite and the outbox)
//   2. online: the outbox is sent now (bounded)
//   3. nothing left and online: sign out. Otherwise the user is told how many
//      notes haven't synced (and that the phone is offline) and must choose
//      "Sign out anyway" as a second step.
//   Either way the account's file stays on the phone: its notes and outbox
//   are parked until that account signs in again (lib/accounts.ts).
//
// Switching accounts: flush, send what can be sent (bounded; what's left
// waits in that account's own outbox, never another's), then switch. Offline
// only while the target's access token is still valid (Q5, lib/auth.tsx).
import type { SyncEngine } from "./engine";

export interface FlowDeps {
  /** Ask the editor to hand over any unsent change (resolves when done, or after its own timeout). */
  flushEditor: () => Promise<void>;
  /** The active account's engine, if signed in. */
  engine: SyncEngine | null;
  /** The phone's connection (NetInfo). */
  online: () => boolean;
}

export interface SignOutCheck {
  /** Nothing unsynced and online: sign out straight away. */
  ready: boolean;
  /** Notes of this account with edits not yet on the server. */
  unsynced: number;
  offline: boolean;
  /** Some of them keep failing (the "Sync problem" state). */
  problem: boolean;
}

/** Steps 1–2 of a chosen sign-out: flush, drain, and say whether it may go ahead without asking again. */
export async function prepareSignOut(deps: FlowDeps, timeoutMs = 8000): Promise<SignOutCheck> {
  await deps.flushEditor().catch(() => {});
  const e = deps.engine;
  if (!e) return { ready: true, unsynced: 0, offline: !deps.online(), problem: false };
  if (deps.online()) await e.syncNow(timeoutMs);
  const unsynced = e.unsyncedCount();
  const offline = !deps.online() || !e.online;
  return { ready: unsynced === 0 && !offline, unsynced, offline, problem: e.status() === "problem" };
}

/** The warning shown when a sign-out needs "Sign out anyway". */
export function signOutWarning(c: SignOutCheck): { title: string; message: string } {
  const notes = `${c.unsynced} ${c.unsynced === 1 ? "note has" : "notes have"}`;
  const parked = "They stay on this phone and sync when you sign in to this account again.";
  if (c.unsynced > 0 && c.offline) {
    return { title: "You're offline", message: `${notes} changes that haven't synced. ${parked}` };
  }
  if (c.unsynced > 0) {
    return {
      title: "Not everything has synced",
      message: `${notes} changes that haven't reached the server${c.problem ? " after several tries" : ""}. ${parked}`,
    };
  }
  return {
    title: "You're offline",
    message: "Everything on this phone is synced, but the sign-out can't reach the server. You'll be signed out on this phone only.",
  };
}

export const SIGN_OUT_ANYWAY = "Sign out anyway";

/** Before switching away from the active account: flush, and send what can be sent quickly. */
export async function prepareSwitch(deps: FlowDeps, timeoutMs = 3000): Promise<void> {
  await deps.flushEditor().catch(() => {});
  if (deps.engine && deps.online()) await deps.engine.syncNow(timeoutMs);
}
