// Roadmap board logic shared by the web's server actions
// (app/actions/roadmapActions.ts, cookie guests included) and the mobile API
// (/api/v1/roadmap/*, bearer users only). docs/mobile/PLAN.md §3.
//
// Every function takes the service-role client: roadmap_votes is service-role
// only, and suggestions are inserted as hidden items no user may write.
// The voter is passed in, so the caller decides who is voting (the web: the
// signed-in user or its guest cookie; the API: the bearer user).

/** Who is voting: a member (by user id) or a web guest (by its cookie token). */
export type RoadmapVoter = { userId: string } | { voterKey: string };

export type RoadmapCategory = "fix" | "feature";

export interface RoadmapBoardItem {
  id: string;
  title: string;
  body: string;
  status: string;
  category: string | null;
  vote_count: number;
  sort_order: number;
  voted: boolean;
}

// The service-role Supabase client, typed loosely so tests can pass a fake.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RoadmapDb = { from: (table: string) => any };

export const SUGGESTION_TITLE_MAX = 120;
export const SUGGESTION_BODY_MAX = 2000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function byVoter(q: any, voter: RoadmapVoter) {
  return "userId" in voter ? q.eq("user_id", voter.userId) : q.eq("voter_key", voter.voterKey);
}

/** The ids of the items this voter has voted for. */
export async function votedItemIds(svc: RoadmapDb, voter: RoadmapVoter): Promise<string[]> {
  const { data, error } = await byVoter(svc.from("roadmap_votes").select("item_id"), voter);
  if (error) throw new Error(error.message ?? "Couldn't load votes");
  return ((data ?? []) as { item_id: string }[]).map((v) => v.item_id);
}

/** Public board: published items, in order, and whether this voter voted for each. */
export async function getRoadmapBoard(svc: RoadmapDb, voter: RoadmapVoter | null): Promise<RoadmapBoardItem[]> {
  const { data: items } = await svc
    .from("roadmap_items")
    .select("id, title, body, status, category, vote_count, sort_order")
    .eq("is_public", true)
    .order("sort_order", { ascending: true });

  const rows = (items ?? []) as Omit<RoadmapBoardItem, "voted">[];
  if (rows.length === 0) return [];

  let voted = new Set<string>();
  if (voter) voted = new Set(await votedItemIds(svc, voter).catch(() => []));
  return rows.map((r) => ({ ...r, voted: voted.has(r.id) }));
}

/** Whether an item is on the public board (the only ones the API lets you vote on). */
export async function isPublicRoadmapItem(svc: RoadmapDb, itemId: string): Promise<boolean> {
  const { data } = await svc.from("roadmap_items").select("id").eq("id", itemId).eq("is_public", true).maybeSingle();
  return !!data;
}

/**
 * Toggle this voter's vote on an item. The count comes back from the item
 * (a trigger keeps roadmap_items.vote_count in step with roadmap_votes).
 */
export async function toggleRoadmapVote(
  svc: RoadmapDb,
  itemId: string,
  voter: RoadmapVoter,
  ip: string | null,
): Promise<{ voted: boolean; count: number }> {
  const { data: existing } = await byVoter(svc.from("roadmap_votes").select("id").eq("item_id", itemId), voter).maybeSingle();

  if (existing) {
    await svc.from("roadmap_votes").delete().eq("id", (existing as { id: string }).id);
  } else {
    await svc.from("roadmap_votes").insert({
      item_id: itemId,
      user_id: "userId" in voter ? voter.userId : null,
      voter_key: "userId" in voter ? null : voter.voterKey,
      ip,
    });
  }

  const { data: item } = await svc.from("roadmap_items").select("vote_count").eq("id", itemId).maybeSingle();
  return { voted: !existing, count: (item as { vote_count?: number } | null)?.vote_count ?? 0 };
}

/** Trimmed and length-capped suggestion fields, or the message to show. */
export function cleanSuggestion(
  title: unknown,
  body: unknown,
  category: unknown,
): { ok: true; title: string; body: string; category: RoadmapCategory } | { ok: false; error: string } {
  const t = (typeof title === "string" ? title : "").trim().slice(0, SUGGESTION_TITLE_MAX);
  const b = (typeof body === "string" ? body : "").trim().slice(0, SUGGESTION_BODY_MAX);
  if (!t) return { ok: false, error: "Give your suggestion a title." };
  if (category !== "fix" && category !== "feature") {
    return { ok: false, error: "Tell us if it's a fix or a new feature." };
  }
  return { ok: true, title: t, body: b, category };
}

/** Submit a suggestion from a signed-in user: hidden (under review) until an admin approves it. */
export async function submitRoadmapSuggestion(
  svc: RoadmapDb,
  userId: string,
  input: { title: unknown; body: unknown; category: unknown },
): Promise<{ success: boolean; error?: string }> {
  const s = cleanSuggestion(input.title, input.body, input.category);
  if (!s.ok) return { success: false, error: s.error };
  const { error } = await svc.from("roadmap_items").insert({
    title: s.title,
    body: s.body,
    status: "under_review",
    source: "community",
    category: s.category,
    is_public: false,
    created_by: userId,
  });
  if (error) return { success: false, error: "Couldn't submit. Please try again." };
  return { success: true };
}
