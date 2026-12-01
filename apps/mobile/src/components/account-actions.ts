// The safe sign-out and account switch, as the screens run them (the rules
// are in sync/session-flow.ts).
import type { AuthState } from "@/lib/auth";
import type { NotesApi } from "@/sync/notes-provider";
import { SIGN_OUT_ANYWAY, signOutWarning } from "@/sync/session-flow";
import { showAlert } from "@/components/dialog";

/**
 * Sign the active account out: confirm, flush the editor, send the outbox,
 * and only then sign out. If anything is unsynced or the phone is offline,
 * say so and require "Sign out anyway". The account's notes stay parked on
 * the phone in every case. `busy` shows progress while the outbox is sent.
 */
export function confirmSignOut(auth: AuthState, notes: NotesApi, busy: (on: boolean) => void, done?: () => void): void {
  const id = auth.activeId;
  if (!id) return;
  showAlert(`Sign out of ${auth.activeEmail || "this account"}?`, "Your notes stay in your account. We'll sync anything still waiting first.", [
    { text: "Cancel", style: "cancel" },
    {
      text: "Sign out",
      style: "destructive",
      onPress: async () => {
        busy(true);
        let check;
        try {
          check = await notes.checkSignOut();
        } finally {
          busy(false);
        }
        if (check.ready) {
          await auth.endSession(id);
          done?.();
          return;
        }
        const w = signOutWarning(check);
        showAlert(w.title, w.message, [
          { text: "Stay signed in", style: "cancel" },
          {
            text: SIGN_OUT_ANYWAY,
            style: "destructive",
            onPress: async () => {
              await auth.endSession(id);
              done?.();
            },
          },
        ]);
      },
    },
  ]);
}

export async function switchAccount(notes: NotesApi, id: string, busy: (on: boolean) => void): Promise<boolean> {
  busy(true);
  try {
    const r = await notes.switchAccount(id);
    if (!r.ok) showAlert("Can't switch right now", r.error);
    return r.ok;
  } finally {
    busy(false);
  }
}

/** One line for an account's sync state. */
export function statusLine(notes: NotesApi): string {
  if (notes.status === "problem") return "Sync problem: some changes keep failing to upload. They're safe on this phone.";
  if (notes.unsyncedCount > 0) {
    const n = `${notes.unsyncedCount} ${notes.unsyncedCount === 1 ? "note" : "notes"} waiting to sync`;
    if (!notes.online) return `${n} · offline`;
    if (notes.serverNotReady) return `${n} · the server doesn't accept app sync yet`;
    return n;
  }
  return notes.online ? "All changes synced" : "Offline · nothing waiting";
}
