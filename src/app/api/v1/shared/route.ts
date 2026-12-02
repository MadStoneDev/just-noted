// GET /api/v1/shared  notes shared with me (the web's getSharedWithMe: owner
//     added me as a reader, or I saved the link), each with its owner and my
//     own tags on it: {success, notes: SharedListItem[]}.
import { getSharedWithMe } from "@/app/actions/sharing";
import { json, withUserScope } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withUserScope(req, "shared:list", async () => {
    const r = await getSharedWithMe();
    return json(r, r.success ? 200 : 500);
  });
}
