// GET  /api/v1/notes/:id/versions?from=&to=  the note's version history, newest
//      first: {success, versions: [{id, title, content, contentFormat,
//      createdAt (ms)}], canFilter}. Same plan rules as the web: capped at the
//      plan's autosaveVersionCap; from/to (ISO) only apply on Scribe
//      (canFilter), otherwise ignored.
// POST /api/v1/notes/:id/versions  {title, content, contentFormat?, reason?:
//      "autosave"|"safety", noteVersion?} → {success}. The phone's periodic
//      snapshots; autosaves follow the web's trim policy.
import * as versions from "@/lib/versions-service";
import { fail, isNoteId, json, readJson, resultResponse, withUser } from "@/lib/api/v1";
import { parseSaveVersion, parseVersionRange } from "@/lib/api/v1-input";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "versions:list", async (db) => {
    const range = parseVersionRange(req.url);
    if (!range.ok) return fail(400, range.error);
    const r = await versions.getVersions(async () => db, id, range.value);
    if (r.failed) return fail(500, "Failed to load versions");
    return json({
      success: true,
      canFilter: r.canFilter,
      versions: r.versions.map((v) => ({
        id: v.id,
        title: v.title,
        content: v.content,
        contentFormat: v.content_format === "html" ? "html" : "markdown",
        createdAt: new Date(v.created_at).getTime(),
      })),
    });
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  if (!isNoteId(id)) return fail(400, "Invalid note id");
  return withUser(req, "versions:save", async (db) => {
    const parsed = parseSaveVersion(await readJson(req));
    if (!parsed.ok) return fail(400, parsed.error);
    const v = parsed.value;
    const r = await versions.saveVersion(async () => db, id, v.title, v.content, v.contentFormat, v.reason, v.noteVersion);
    return r.success ? resultResponse(r) : fail(500, "Failed to save version");
  });
}
