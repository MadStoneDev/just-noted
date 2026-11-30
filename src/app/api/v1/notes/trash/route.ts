// GET /api/v1/notes/trash  the caller's trashed notes, newest deletion first.
import * as notes from "@/lib/notes-service";
import { supabaseToCombi } from "@/types/combined-notes";
import { json, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUser(req, "notes:trash", async (db) => {
    const r = await notes.getTrashedNotes(async () => db);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return json({ success: r.success, notes: (r.notes as any[]).map(supabaseToCombi) }, r.success ? 200 : 500);
  });
}
