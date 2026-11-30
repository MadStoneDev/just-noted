// Move guest (Valkey) notes into the signed-in account (PLAN.md §4, "Moving
// guest notes into an account"). Used by POST /api/v1/guest/move-to-account.
//
// The notes keep their ids, so the move is idempotent: a crash or a lost
// response is repaired by sending the same request again.
//   1. Read the guest's notes; keep the requested ones.
//   2. Insert each into Supabase as the caller (RLS: author = caller). A note
//      whose id is already in the account (an earlier attempt landed) counts
//      as moved. An id that exists but isn't the caller's fails, and stays a
//      guest note.
//   3. Delete from Valkey only the notes confirmed in the account.
// A "transfer" version-history entry is written for each new cloud note, as
// the web's Move to Cloud does.
//
// No note cap: both plans allow unlimited notes (lib/plans.ts). If one is
// added, it is enforced in step 2.
//
// Not a "use server" file.

import { redisToCombi, combiToSupabase, type RedisNote } from "@/types/combined-notes";
import { readAllNotes, deleteNote as hdelNote } from "@/utils/redis/note-store";
import type { NoteDb } from "@/lib/notes-service";

export const MOVE_MAX_NOTES = 500;

export interface GuestStore {
  readAll(guestId: string): Promise<RedisNote[]>;
  remove(guestId: string, noteId: string): Promise<boolean>;
}

export const valkeyGuestStore: GuestStore = {
  readAll: (id) => readAllNotes(id),
  remove: (id, noteId) => hdelNote(id, noteId),
};

export interface MoveResult {
  success: boolean;
  /** In the account now (and gone from the guest notes). */
  moved: string[];
  /** Still guest notes (not found, or the insert failed). */
  failed: string[];
  error?: string;
}

export async function moveGuestNotesToAccount(
  db: NoteDb,
  guestId: string,
  noteIds: string[],
  store: GuestStore = valkeyGuestStore,
): Promise<MoveResult> {
  const wanted = [...new Set(noteIds)].slice(0, MOVE_MAX_NOTES);
  if (wanted.length === 0) return { success: true, moved: [], failed: [] };

  let guestNotes: RedisNote[];
  try {
    guestNotes = await store.readAll(guestId);
  } catch (e) {
    console.error("[guest-move] read failed:", e);
    return { success: false, moved: [], failed: wanted, error: "Couldn't read your local notes" };
  }
  const byId = new Map(guestNotes.map((n) => [n.id, n]));
  const { supabase, userId } = db;

  // Already in the account (a previous attempt landed, its response was lost).
  const { data: existingRows, error: existingErr } = await supabase
    .from("notes")
    .select("id")
    .eq("author", userId)
    .in("id", wanted);
  if (existingErr) {
    return { success: false, moved: [], failed: wanted, error: "Couldn't reach your account" };
  }
  const inAccount = new Set(((existingRows ?? []) as { id: string }[]).map((r) => r.id));

  const moved: string[] = [];
  const failed: string[] = [];
  for (const id of wanted) {
    const note = byId.get(id);
    if (inAccount.has(id)) {
      // Landed earlier; finish the move by removing the guest copy (if any).
      if (note) await store.remove(guestId, id).catch(() => false);
      moved.push(id);
      continue;
    }
    if (!note) {
      failed.push(id);
      continue;
    }
    const combi = redisToCombi(note);
    const row = combiToSupabase({ ...combi, author: userId, source: "supabase", notebookId: null, version: 1 });
    const { error } = await supabase.from("notes").insert(row);
    if (error) {
      console.error(`[guest-move] insert failed note=${id} code=${(error as { code?: string }).code}`);
      failed.push(id);
      continue;
    }
    await supabase
      .from("note_versions")
      .insert({
        note_id: id,
        author: userId,
        title: combi.title,
        content: combi.content,
        content_format: combi.contentFormat || "markdown",
        reason: "transfer",
        note_version: 1,
      })
      .then(
        () => undefined,
        () => undefined,
      );
    await store.remove(guestId, id).catch(() => false);
    moved.push(id);
  }
  return { success: failed.length === 0, moved, failed };
}
