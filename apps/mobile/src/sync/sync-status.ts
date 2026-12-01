// What the note header's sync icon says, and the sheet it opens (account
// notes only; local notes never show it). Same states and wording as the
// web's save status (active-note-editor.tsx: Saving… / Not saved / Sync
// problem / Synced, and "Offline: changes saved locally"). Colours: grey and
// the waiting cloud for offline and anything still on its way; amber only for
// failures while online (server errors, a change the server refused), the
// accent for Synced. No connection is never a failure: the engine doesn't
// count those attempts (engine.ts `unreachable`).
// Pure, so it's tested.

export type SyncTone = "accent" | "muted" | "amber";
export type SyncIcon = "synced" | "saving" | "pending" | "problem";

export interface NoteSyncInput {
  /** Queued writes for this note. */
  ops: number;
  /** Failed attempts of its most-tried queued write. */
  attempts: number;
  /** Its last error (for the sheet). */
  lastError: string | null;
  /** The engine is sending one of this note's writes right now. */
  sending: boolean;
  /** The phone has a connection. */
  online: boolean;
  /** The server has no /api/v1 yet (writes wait, not a failure). */
  serverNotReady: boolean;
  /** Queued writes for the whole account. */
  accountOps: number;
  /** After this many failed attempts it's "Sync problem" (the web's QUEUE_PROBLEM_RETRIES). */
  problemAfter: number;
}

export interface NoteSyncView {
  label: string;
  tone: SyncTone;
  icon: SyncIcon;
  /** The sheet: a heading and plain-words explanation. */
  title: string;
  body: string;
  /** "Sync now" shows (only with a connection and something to send). */
  canSyncNow: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Errors a server sends when it refuses a change outright (not worth retrying as is). */
export function isRejection(error: string | null): boolean {
  if (!error) return false;
  return /^(Invalid|.*too long|.*not allowed|.*forbidden|.*permission|HTTP 4(0[0-3]|1\d|2[0-8]))/i.test(error) && !/HTTP 40[18]|HTTP 429/.test(error);
}

export function noteSyncView(i: NoteSyncInput): NoteSyncView {
  const waiting = i.accountOps > 0 ? plural(i.accountOps, "change waiting to sync", "changes waiting to sync") : "";
  if (i.ops === 0) {
    return {
      label: "Synced",
      tone: "accent",
      icon: "synced",
      title: "Synced",
      body: i.online
        ? "This note is saved to your account and up to date."
        : "This note is saved to your account. You're offline now; new changes are saved on your phone and sync when you're back online.",
      canSyncNow: i.online && i.accountOps > 0,
    };
  }
  if (!i.online) {
    return {
      label: "Waiting to sync",
      tone: "muted",
      icon: "pending",
      title: "You're offline",
      body: `This note is saved on your phone and will sync when you're back online.${waiting ? ` ${waiting}.` : ""}`,
      canSyncNow: false,
    };
  }
  if (i.serverNotReady) {
    return {
      label: "Waiting to sync",
      tone: "muted",
      icon: "pending",
      title: "Waiting to sync",
      body: `This note is saved on your phone. The server doesn't accept app sync yet; it goes up automatically once it does.${waiting ? ` ${waiting}.` : ""}`,
      canSyncNow: true,
    };
  }
  const rejected = i.attempts > 0 && isRejection(i.lastError);
  if (i.attempts >= i.problemAfter || rejected) {
    const why = i.lastError ? `\n\nThe server said: ${i.lastError}` : "";
    return {
      label: "Sync problem",
      tone: "amber",
      icon: "problem",
      title: rejected ? "The server refused this change" : "Sync problem",
      body: rejected
        ? `This note is safe on your phone, but the server didn't accept the last change. Try Sync now; if it keeps happening, copy the text into a new note.${why}`
        : `You're connected, but syncing this note keeps failing. It's safe on your phone and keeps retrying. Try Sync now, or check back later.${why}`,
      canSyncNow: true,
    };
  }
  if (i.attempts > 0) {
    return {
      label: "Not saved",
      tone: "amber",
      icon: "pending",
      title: "Not saved yet",
      body: `Your last edit hasn't reached the server yet. It's saved on your phone, queued, and will retry.${waiting ? ` ${waiting}.` : ""}`,
      canSyncNow: true,
    };
  }
  return {
    label: "Saving…",
    tone: "muted",
    icon: "saving",
    title: "Saving…",
    body: `This note is saved on your phone and is being sent to your account.${waiting ? ` ${waiting}.` : ""}`,
    canSyncNow: !i.sending,
  };
}

// ── The notes list's status dot (the web's note card / sidebar dot) ────────
// Same meanings as the web: green = saved to the cloud, grey = saved on this
// device only, amber = changes not synced yet (the web's "Saving…"), red = a
// conflicted copy to review. On the phone "not synced yet" also covers
// offline and "Sync problem" (with the detail in its explanation).

export type DotKind = "cloud" | "local" | "pending" | "conflict";

/** The web's green for "Saved to cloud" (note-card.tsx #3DA35D). */
export const DOT_CLOUD_GREEN = "#3DA35D";

export interface NoteDot {
  kind: DotKind;
  label: string;
  description: string;
}

export function noteDot(n: { title: string | null; source: string }, state: "synced" | "waiting" | "problem", online: boolean): NoteDot {
  if (/conflicted copy/i.test(n.title || "")) {
    return { kind: "conflict", label: "Conflicted copy", description: "Two versions of this note diverged. Open it to review and merge." };
  }
  if (n.source !== "supabase") {
    return { kind: "local", label: "Saved on this device", description: "This note is saved on this phone only. Sign in and move it to your account to sync and back it up." };
  }
  if (state === "problem") {
    return {
      kind: "pending",
      label: "Sync problem",
      description: "You're connected, but this note keeps failing to sync. It's safe on this phone and keeps retrying.",
    };
  }
  if (state === "waiting") {
    return {
      kind: "pending",
      label: online ? "Not synced yet" : "Waiting for a connection",
      description: online
        ? "Your latest changes are saved on this phone and being sent to your account."
        : "You're offline. This note is saved on your phone and will sync when you're back online.",
    };
  }
  return { kind: "cloud", label: "Saved to cloud", description: "This note is saved to your account and backed up across your devices." };
}
