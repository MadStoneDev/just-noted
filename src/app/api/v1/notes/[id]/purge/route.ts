// POST /api/v1/notes/:id/purge  delete a trashed note for good.
import * as notes from "@/lib/notes-service";
import { fail, isNoteId, resultResponse, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "notes:purge", async (db) =>
    resultResponse(await notes.permanentlyDeleteNote(async () => db, id)),
  );
}
