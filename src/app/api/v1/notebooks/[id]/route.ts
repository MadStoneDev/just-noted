// PATCH  /api/v1/notebooks/:id  {name?, colour?, isPrivate?, parentId? (null =
//        top level), description?, goal?, sortIndex?, displayOrder?}
//        → {success, notebook}. Same function as the web's updateNotebook.
// DELETE /api/v1/notebooks/:id  → {success}. Its notes become loose (ON
//        DELETE SET NULL); deleting a notebook that's already gone succeeds.
import * as notebooks from "@/lib/notebooks-service";
import { fail, isNoteId, readJson, resultResponse, withUser } from "@/lib/api/v1";
import { parseUpdateNotebook } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid notebook id");
  return withUser(req, "notebooks:update", async (db) => {
    const parsed = parseUpdateNotebook(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    return resultResponse(await notebooks.updateNotebook(async () => db, id, parsed.value));
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid notebook id");
  return withUser(req, "notebooks:delete", async (db) =>
    resultResponse(await notebooks.deleteNotebook(async () => db, id)),
  );
}
