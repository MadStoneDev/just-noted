"use server";

import { createClient, createServiceRoleClient } from "@/utils/supabase/server";

// Admin access is authors.role >= 10 (see 20260925_author_role.sql). 3 = default
// user; lower values are reserved for moderation standing (warned/reported/banned).
export const ADMIN_ROLE = 10;

async function getSessionRole(): Promise<{ userId: string | null; role: number }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { userId: null, role: 0 };
  // RLS lets a user read their own authors row, so the session client is enough.
  const { data } = await supabase
    .from("authors")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  const role = typeof (data as any)?.role === "number" ? (data as any).role : 3;
  return { userId: user.id, role };
}

/** Cosmetic gate for rendering admin UI. The real gate is assertAdmin, server-side. */
export async function amIAdmin(): Promise<boolean> {
  const { role } = await getSessionRole();
  return role >= ADMIN_ROLE;
}

/**
 * Authorise an admin action. Returns the caller's user id, or throws if they are
 * not an admin. EVERY admin server action must call this first — never trust the
 * client to have hidden the UI.
 */
export async function assertAdmin(): Promise<string> {
  const { userId, role } = await getSessionRole();
  if (!userId || role < ADMIN_ROLE) {
    throw new Error("Not authorized");
  }
  return userId;
}

// ---------------------------------------------------------------------------
// Roadmap moderation (P4). Community suggestions land hidden; an admin approves
// (publishes) or declines them here instead of via SQL.
// ---------------------------------------------------------------------------

export interface PendingSuggestion {
  id: string;
  title: string;
  body: string;
  vote_count: number;
  created_at: string;
}

export async function getPendingSuggestions(): Promise<PendingSuggestion[]> {
  await assertAdmin();
  const svc = createServiceRoleClient();
  const { data } = await svc
    .from("roadmap_items")
    .select("id, title, body, vote_count, created_at")
    .eq("source", "community")
    .eq("is_public", false)
    .neq("status", "declined")
    .order("created_at", { ascending: false });
  return (data ?? []) as PendingSuggestion[];
}

export async function approveSuggestion(
  id: string,
  status: "under_review" | "planned" | "in_progress" | "shipped" = "planned",
): Promise<{ success: boolean }> {
  await assertAdmin();
  const svc = createServiceRoleClient();
  const { error } = await svc
    .from("roadmap_items")
    .update({ is_public: true, status, updated_at: new Date().toISOString() } as any)
    .eq("id", id);
  return { success: !error };
}

export async function declineSuggestion(id: string): Promise<{ success: boolean }> {
  await assertAdmin();
  const svc = createServiceRoleClient();
  const { error } = await svc
    .from("roadmap_items")
    .update({ status: "declined", is_public: false, updated_at: new Date().toISOString() } as any)
    .eq("id", id);
  return { success: !error };
}

// ---------------------------------------------------------------------------
// Roadmap items CRUD (manage the board directly — add/edit/restatus/reorder).
// ---------------------------------------------------------------------------

export const ROADMAP_STATUSES = [
  "under_review",
  "planned",
  "in_progress",
  "shipped",
  "declined",
] as const;
export type RoadmapStatusValue = (typeof ROADMAP_STATUSES)[number];

export interface AdminRoadmapItem {
  id: string;
  title: string;
  body: string;
  status: string;
  source: string;
  is_public: boolean;
  vote_count: number;
  sort_order: number;
}

export async function getAllRoadmapItems(): Promise<AdminRoadmapItem[]> {
  await assertAdmin();
  const svc = createServiceRoleClient();
  const { data } = await svc
    .from("roadmap_items")
    .select("id, title, body, status, source, is_public, vote_count, sort_order")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false });
  return (data ?? []) as AdminRoadmapItem[];
}

export interface RoadmapItemInput {
  title: string;
  body?: string;
  status?: RoadmapStatusValue;
  is_public?: boolean;
  sort_order?: number;
}

export async function createRoadmapItem(
  fields: RoadmapItemInput,
): Promise<{ success: boolean; error?: string }> {
  await assertAdmin();
  const title = (fields.title || "").trim().slice(0, 120);
  if (!title) return { success: false, error: "Title is required." };
  const svc = createServiceRoleClient();
  const { error } = await svc.from("roadmap_items").insert({
    title,
    body: (fields.body || "").trim().slice(0, 2000),
    status: fields.status ?? "planned",
    source: "official",
    is_public: fields.is_public ?? true,
    sort_order: fields.sort_order ?? 0,
  } as any);
  return { success: !error };
}

export async function updateRoadmapItem(
  id: string,
  fields: Partial<RoadmapItemInput>,
): Promise<{ success: boolean }> {
  await assertAdmin();
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (fields.title !== undefined) patch.title = fields.title.trim().slice(0, 120);
  if (fields.body !== undefined) patch.body = fields.body.trim().slice(0, 2000);
  if (fields.status !== undefined) patch.status = fields.status;
  if (fields.is_public !== undefined) patch.is_public = fields.is_public;
  if (fields.sort_order !== undefined) patch.sort_order = fields.sort_order;
  const svc = createServiceRoleClient();
  const { error } = await svc.from("roadmap_items").update(patch as any).eq("id", id);
  return { success: !error };
}

export async function deleteRoadmapItem(id: string): Promise<{ success: boolean }> {
  await assertAdmin();
  const svc = createServiceRoleClient();
  const { error } = await svc.from("roadmap_items").delete().eq("id", id);
  return { success: !error };
}
