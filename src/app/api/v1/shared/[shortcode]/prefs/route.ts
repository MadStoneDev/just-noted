// PATCH /api/v1/shared/:shortcode/prefs  {source: "granted"|"saved", pinned?,
//       hidden?}: pin or hide a note shared with me, in my own view only (the
//       web's setSharedNotePinned / setSharedNoteHidden; saved notes can't be
//       hidden, as on the web).
import { setSharedNoteHidden, setSharedNotePinned } from "@/app/actions/sharing";
import { fail, json, readJson, withUserScope } from "@/lib/api/v1";
import { isShortcode, parseSharedPrefs } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ shortcode: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const { shortcode } = await params;
  if (!isShortcode(shortcode)) return fail(400, "Invalid shortcode");
  return withUserScope(req, "shared:prefs", async () => {
    const parsed = parseSharedPrefs(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const { source, pinned, hidden } = parsed.value;
    if (pinned !== undefined) {
      const r = await setSharedNotePinned(shortcode, source, pinned);
      if (!r.success) return json(r, /not found/i.test(r.error ?? "") ? 404 : 500);
    }
    if (hidden !== undefined) {
      const r = await setSharedNoteHidden(shortcode, hidden);
      if (!r.success) return json(r, /not found/i.test(r.error ?? "") ? 404 : 500);
    }
    return json({ success: true });
  });
}
