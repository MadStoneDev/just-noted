// POST /api/v1/notebooks  create {name, colour?, isPrivate?, parentId?, description?, goal?}
// → {success, notebook} (core's Notebook). Same function as the web's
// createNotebook: the plan's notebook cap (403 with `limit: "notebooks"`,
// `max`), name/description/goal validation and the 2-level nesting rule (400).
import * as notebooks from "@/lib/notebooks-service";
import { fail, readJson, resultResponse, withUser } from "@/lib/api/v1";
import { parseCreateNotebook } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return withUser(req, "notebooks:create", async (db) => {
    const parsed = parseCreateNotebook(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    return resultResponse(await notebooks.createNotebook(async () => db, parsed.value));
  });
}
