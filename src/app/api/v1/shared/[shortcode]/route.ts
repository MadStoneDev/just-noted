// GET   /api/v1/shared/:shortcode  a note shared with me, as the web's shared
//       note view loads it (sharingOperation "getByShortcode"): {success,
//       note: {id, title, content, content_format, updated_at, authorUsername,
//       authorAvatar, canEdit, editBlockedByOwnerPlan, shareInfo}}. No access:
//       403 / 404.
// PATCH /api/v1/shared/:shortcode  {title, content, contentFormat?}: an
//       editor's save (sharingOperation "saveSharedNote": edit access and the
//       owner's collaboration plan re-checked, never blanks the note).
import { sharingOperation } from "@/app/actions/sharing";
import { fail, json, readJson, shareStatus, withUserScope } from "@/lib/api/v1";
import { isShortcode, parseSharedSave } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ shortcode: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { shortcode } = await params;
  if (!isShortcode(shortcode)) return fail(400, "Invalid shortcode");
  return withUserScope(req, "shared:get", async () => {
    const r = (await sharingOperation({ operation: "getByShortcode", shortcode, currentUsername: null })) as {
      success: boolean;
      error?: string;
    };
    // A password-protected link isn't opened in the app (people added by email
    // never need the password): the web asks for it.
    if (!r.success && r.error === "PASSWORD_REQUIRED") return json(r, 403);
    return json(r, shareStatus(r));
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { shortcode } = await params;
  if (!isShortcode(shortcode)) return fail(400, "Invalid shortcode");
  return withUserScope(req, "shared:save", async (db) => {
    const parsed = parseSharedSave(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const r = (await sharingOperation({
      operation: "saveSharedNote",
      shortcode,
      title: parsed.value.title,
      content: parsed.value.content,
      contentFormat: parsed.value.contentFormat,
      currentUserId: db.userId,
    })) as { success: boolean; error?: string };
    return json(r, shareStatus(r));
  });
}
