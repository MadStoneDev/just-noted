// Move local notes (on this phone only) into the signed-in account, on the
// phone (PLAN.md §4): each note becomes an account note with the SAME id,
// written to the account's SQLite at once and queued as a create, then the
// local copy goes. Works offline: the account's outbox uploads them when the
// server can take them. A note keeps its text, title, pin and dates.
//
// Pure apart from the two engines, so it's tested.
import type { CombinedNote } from "@justnoted/core";
import type { SyncEngine } from "./engine";

export function moveLocalNotesToAccount(local: SyncEngine, account: SyncEngine, accountId: string, ids: string[]): number {
  let moved = 0;
  for (const id of ids) {
    const note = local.store.getNote(id);
    if (!note || note.deletedAt) continue;
    if (account.store.getNote(id)) {
      // Already moved (an earlier attempt got this far): just drop the local copy.
      local.remove(id);
      moved++;
      continue;
    }
    const cloud: CombinedNote = {
      ...note,
      author: accountId,
      source: "supabase",
      notebookId: null,
      version: 1,
      localEdit: undefined,
    };
    account.create(cloud);
    local.remove(id);
    moved++;
  }
  return moved;
}
