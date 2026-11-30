// Guest notes (Valkey), authenticated by the guest id + device secret headers
// (lib/api/guest-auth.ts). Same operations as the web's noteOperation("redis").
// GET  /api/v1/guest/notes  all of the guest's notes
// POST /api/v1/guest/notes  create {note: RedisNote}
import { guestNoteOperation } from "@/lib/guest-notes";
import { fail, isNoteId, readJson, resultResponse, withGuest } from "@/lib/api/v1";
import { validateNoteContentLength, validateNoteTitleLength } from "@/utils/validation";
import type { RedisNote } from "@/types/combined-notes";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return withGuest(req, "notes:list", async (guestId) =>
    resultResponse(await guestNoteOperation({ operation: "getAll", userId: guestId })),
  );
}

export async function POST(req: Request) {
  return withGuest(req, "notes:create", async (guestId) => {
    const b = await readJson(req);
    const n = b?.note as Record<string, unknown> | undefined;
    if (!n || !isNoteId(n.id)) return fail(400, "Invalid note: a UUID id is required");
    const title = typeof n.title === "string" ? n.title : "";
    const content = typeof n.content === "string" ? n.content : "";
    if (!validateNoteTitleLength(title).valid || !validateNoteContentLength(content).valid) {
      return fail(400, "Invalid note: too long");
    }
    const now = Date.now();
    const note: RedisNote = {
      id: n.id,
      author: guestId,
      title,
      content,
      pinned: n.pinned === true,
      isPrivate: n.isPrivate !== false,
      isCollapsed: n.isCollapsed === true,
      order: typeof n.order === "number" && n.order >= 0 ? Math.floor(n.order) : 0,
      createdAt: typeof n.createdAt === "number" ? n.createdAt : now,
      updatedAt: now,
      goal: typeof n.goal === "number" ? n.goal : 0,
      goal_type: n.goal_type === "words" || n.goal_type === "characters" ? n.goal_type : "",
      contentFormat: n.contentFormat === "html" ? "html" : "markdown",
      version: 1,
    };
    return resultResponse(await guestNoteOperation({ operation: "create", userId: guestId, note }));
  });
}
