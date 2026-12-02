import crypto from "node:crypto";
import { adminClient } from "./admin";

// Roadmap items for the roadmap specs. Each spec seeds its own published items
// (service role) in a beforeAll and deletes exactly those ids (and their votes)
// in afterAll, so specs never depend on — or touch — other rows on the board.
//
// Every seeded title starts with ROADMAP_TITLE_PREFIX and carries a per-seed
// run id. global-setup / global-teardown purge any prefixed rows left behind by
// a crashed run (no tests are running at those points, so that can't pull data
// out from under a parallel spec).

export const ROADMAP_TITLE_PREFIX = "[e2e roadmap]";

export type RoadmapStatus = "under_review" | "planned" | "in_progress" | "shipped";

export interface SeedRoadmapItem {
  status: RoadmapStatus;
  title: string;
  body?: string;
  category?: "fix" | "feature" | null;
}

export interface SeededRoadmap {
  runId: string;
  ids: string[];
  /** The full (prefixed, run-scoped) title of each seeded item, in input order. */
  titles: string[];
}

export async function seedRoadmapItems(items: SeedRoadmapItem[]): Promise<SeededRoadmap> {
  const runId = crypto.randomBytes(3).toString("hex");
  const rows = items.map((it, i) => ({
    title: `${ROADMAP_TITLE_PREFIX} ${it.title} ${runId}`,
    body: it.body ?? "",
    status: it.status,
    category: it.category ?? null,
    source: "official",
    is_public: true,
    // Ahead of other rows, so a seeded item is near the top of its list.
    sort_order: -1000 + i,
  }));
  const { data, error } = await adminClient().from("roadmap_items").insert(rows).select("id, title");
  if (error || !data) throw new Error(`seed roadmap_items: ${error?.message}`);
  const byTitle = new Map((data as { id: string; title: string }[]).map((r) => [r.title, r.id]));
  return { runId, ids: rows.map((r) => byTitle.get(r.title)!), titles: rows.map((r) => r.title) };
}

/** Delete these items and any votes on them. Safe to call with a partial / empty seed. */
export async function deleteRoadmapItems(ids: string[]): Promise<void> {
  if (!ids.length) return;
  const db = adminClient();
  // ON DELETE CASCADE covers votes too; delete them explicitly anyway so a vote
  // a test cast is gone even if the item delete fails.
  const { error: vErr } = await db.from("roadmap_votes").delete().in("item_id", ids);
  const { error } = await db.from("roadmap_items").delete().in("id", ids);
  if (vErr || error) throw new Error(`cleanup roadmap: ${(vErr ?? error)!.message}`);
}

/** Remove every prefixed item (crashed-run leftovers). Only for global setup / teardown. */
export async function purgeSeededRoadmapItems(): Promise<number> {
  const db = adminClient();
  const { data, error } = await db.from("roadmap_items").select("id").like("title", `${ROADMAP_TITLE_PREFIX}%`);
  if (error) throw new Error(`list seeded roadmap items: ${error.message}`);
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  await deleteRoadmapItems(ids);
  return ids.length;
}
