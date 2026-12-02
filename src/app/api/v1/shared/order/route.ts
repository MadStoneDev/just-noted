// PUT /api/v1/shared/order  {source: "granted"|"saved", shortcodes}: my
//     manual order for notes shared with me, one list at a time (the web's
//     reorderSharedNotes: sort_order = position).
import { reorderSharedNotes } from "@/app/actions/sharing";
import { fail, json, readJson, withUserScope } from "@/lib/api/v1";
import { parseSharedOrder } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

export async function PUT(req: Request) {
  return withUserScope(req, "shared:order", async () => {
    const parsed = parseSharedOrder(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const r = await reorderSharedNotes(parsed.value.source, parsed.value.shortcodes);
    return json(r, r.success ? 200 : 500);
  });
}
