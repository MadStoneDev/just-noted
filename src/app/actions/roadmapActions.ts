"use server";

import { createClient, createServiceRoleClient } from "@/utils/supabase/server";
import { cookies, headers } from "next/headers";
import crypto from "crypto";
import {
  getRoadmapBoard,
  submitRoadmapSuggestion,
  toggleRoadmapVote,
  type RoadmapBoardItem,
  type RoadmapVoter,
} from "@/lib/roadmap-service";

export type { RoadmapBoardItem };

// Guest voters are identified by a token in this cookie; members by user_id.
// The board logic lives in lib/roadmap-service.ts (shared with /api/v1/roadmap).
const VOTER_COOKIE = "jn_roadmap_voter";
const YEAR2 = 60 * 60 * 24 * 365 * 2;

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/** Public board: published items + whether the current viewer has voted for each. */
export async function getRoadmap(): Promise<RoadmapBoardItem[]> {
  const userId = await currentUserId();
  const voterKey = (await cookies()).get(VOTER_COOKIE)?.value ?? null;
  const voter: RoadmapVoter | null = userId ? { userId } : voterKey ? { voterKey } : null;
  return getRoadmapBoard(createServiceRoleClient(), voter);
}

/** Toggle the caller's vote on an item. Sets a guest cookie on first vote. */
export async function toggleVote(itemId: string): Promise<{ voted: boolean; count: number }> {
  const svc = createServiceRoleClient();
  const userId = await currentUserId();
  const cookieStore = await cookies();
  const hdrs = await headers();
  const ip = (hdrs.get("x-forwarded-for") || "").split(",")[0].trim() || null;

  let voterKey = cookieStore.get(VOTER_COOKIE)?.value ?? null;
  if (!userId && !voterKey) {
    voterKey = crypto.randomUUID();
    cookieStore.set(VOTER_COOKIE, voterKey, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: YEAR2,
      path: "/",
    });
  }

  return toggleRoadmapVote(svc, itemId, userId ? { userId } : { voterKey: voterKey as string }, ip);
}

/** Submit a feature suggestion — hidden until an admin approves it. */
export async function submitSuggestion(
  title: string,
  body: string,
  category: "fix" | "feature",
): Promise<{ success: boolean; error?: string }> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: "Sign in to suggest a feature." };
  return submitRoadmapSuggestion(createServiceRoleClient(), userId, { title, body, category });
}
