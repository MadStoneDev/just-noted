// PUT /api/v1/notes/:id/share/link  {linkPermission: "off"|"view"|"edit",
//     isAnonymous, password?, expiresAt}: the link's settings, as the web's
//     share sheet saves them (sharingOperation "share" without a person), so
//     the same rules: a "Can edit" link needs Scribe (403 UPGRADE_REQUIRED),
//     and a Can edit link always shows the owner's name. `password` absent
//     keeps the current one; null removes it. Answers with the new state
//     (GET …/share).
import { sharingOperation } from "@/app/actions/sharing";
import { fail, isNoteId, json, readJson, shareStatus, withUserScope } from "@/lib/api/v1";
import { parseShareLink } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUserScope(req, "share:link", async (db) => {
    const parsed = parseShareLink(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const v = parsed.value;
    const r = (await sharingOperation({
      operation: "share",
      noteId: id,
      isPublic: v.linkPermission !== "off",
      linkPermission: v.linkPermission,
      currentUserId: db.userId,
      storage: "supabase",
      isAnonymous: v.linkPermission === "edit" ? false : v.isAnonymous,
      ...(v.password !== undefined ? { password: v.password } : {}),
      expiresAt: v.expiresAt,
    })) as { success: boolean; error?: string };
    if (!r.success) return json(r, shareStatus(r));
    const state = (await sharingOperation({ operation: "getUsers", noteId: id, currentUserId: db.userId })) as Record<string, unknown>;
    return json(state, state.success ? 200 : shareStatus(state as { error?: string }));
  });
}
