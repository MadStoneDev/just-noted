// POST /api/v1/roadmap/suggestions  { title, body, category: "fix" | "feature" }
// → { success } or 400 { success: false, error }. Same rules as the web's
// submitSuggestion: trimmed, capped (120 / 2000), and saved hidden as
// under_review until an admin approves it.
import { createServiceRoleClient } from "@/utils/supabase/server";
import { submitRoadmapSuggestion } from "@/lib/roadmap-service";
import { checkRateLimit } from "@/utils/rate-limit";
import { fail, json, readJson, withUser } from "@/lib/api/v1";

export const dynamic = "force-dynamic";

// On top of withUser's per-request budget: suggestions land in the admin's queue.
const SUGGEST_LIMIT = { limit: 20, windowMs: 60 * 60_000 };

export async function POST(req: Request) {
  return withUser(req, "roadmap:suggest", async (db) => {
    const body = await readJson(req);
    if (!body) return fail(400, "Invalid data");
    const rl = await checkRateLimit(db.userId, "api-v1:roadmap:suggest-hourly", SUGGEST_LIMIT.limit, SUGGEST_LIMIT.windowMs);
    if (!rl.allowed) return fail(429, "Too many suggestions. Try again later.");
    const r = await submitRoadmapSuggestion(createServiceRoleClient(), db.userId, {
      title: body.title,
      body: body.body,
      category: body.category,
    });
    return json(r, r.success ? 200 : r.error?.startsWith("Couldn't") ? 500 : 400);
  });
}
