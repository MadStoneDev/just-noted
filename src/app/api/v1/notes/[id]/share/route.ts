// GET    /api/v1/notes/:id/share  who has access: {success, shortcode, users:
//        [{username, role}], linkPermission, canCollaborate, maxCollaborators}
// POST   /api/v1/notes/:id/share  {email | username, role: "view"|"edit"}:
//        share with a person by email, or change someone's role. The web's share sheet code
//        (sharingOperation "share"), so the same rules and plan limits:
//        an editor needs a collaboration plan (403 UPGRADE_REQUIRED) and the
//        plan's editor cap (403 COLLAB_LIMIT, with `limit`).
// DELETE /api/v1/notes/:id/share  stop sharing (every person and the link).
import { sharingOperation } from "@/app/actions/sharing";
import { fail, isNoteId, json, readJson, shareStatus, withUserScope } from "@/lib/api/v1";
import { parseSharePerson } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "share:get", async (db) => {
    const r = (await sharingOperation({ operation: "getUsers", noteId: id, currentUserId: db.userId })) as Record<string, unknown>;
    return json(r, r.success ? 200 : shareStatus(r as { error?: string }));
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "share:add", async (db) => {
    const parsed = parseSharePerson(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const r = (await sharingOperation({
      operation: "share",
      noteId: id,
      isPublic: false,
      username: parsed.value.person,
      role: parsed.value.role,
      currentUserId: db.userId,
      storage: "supabase",
    })) as { success: boolean; error?: string };
    return json(r, shareStatus(r));
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "share:stop", async (db) => {
    const r = (await sharingOperation({ operation: "stopSharing", noteId: id, currentUserId: db.userId })) as { success: boolean; error?: string };
    return json(r, shareStatus(r));
  });
}
