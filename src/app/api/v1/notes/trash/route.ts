// GET /api/v1/notes/trash  the caller's trashed notes still recoverable, newest
// deletion first, filtered exactly as the web's Trash view (lib/retention.ts
// recoverableTrash): {success, notes: [CombinedNote & {deletedAt,
// recoverableUntil (ms)}], retentionDays, graceAnchor (ms | null)}.
import * as notes from "@/lib/notes-service";
import { getTrashRetention } from "@/lib/plan-service";
import { recoverableTrash } from "@/lib/retention";
import { supabaseToCombi } from "@/types/combined-notes";
import { fail, json, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUser(req, "notes:trash", async (db) => {
    const [r, retention] = await Promise.all([notes.getTrashedNotes(async () => db), getTrashRetention(db)]);
    if (!r.success) return fail(500, "Failed to load trash");
    const graceAnchor = retention.graceAnchor ? new Date(retention.graceAnchor).getTime() : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all = (r.notes as any[]).map(supabaseToCombi);
    return json({
      success: true,
      notes: recoverableTrash(all, retention.retentionDays, graceAnchor ?? 0),
      retentionDays: retention.retentionDays,
      graceAnchor,
    });
  });
}
