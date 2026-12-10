import type { SupabaseClient } from "@supabase/supabase-js";

export const DEMO_MARK: string;
export const SAMPLE: {
  notebook: { name: string; colour: string; description: string };
  tag: { name: string; color: string };
  notes: { key: string; title: string; inNotebook: boolean; tagged: boolean; content: string }[];
};
export function findUserByEmail(svc: SupabaseClient, email: string): Promise<{ id: string; email?: string } | null>;
export function seedReviewAccount(
  svc: SupabaseClient,
  email: string,
  opts?: { adopt?: boolean; log?: (m: string) => void },
): Promise<{ userId: string; created: boolean; noteIds: string[]; notebookId: string; tagId: string }>;
