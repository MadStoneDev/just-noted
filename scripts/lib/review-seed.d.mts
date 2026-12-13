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
export const SHOWCASE: {
  usernames: { main: string; partner: string };
  notebooks: { key: string; name: string; colour: string; cover_type: string; cover_value: string; description: string }[];
  tags: { key: string; name: string; color: string }[];
  notes: { title: string; notebook: string | null; tags: string[]; pinned?: boolean; ageMinutes: number; content: string }[];
  shared: { title: string; ageMinutes: number; content: string; chat: { from: "main" | "partner"; body: string; minutesAgo: number }[] };
};
export function seedShowcase(
  svc: SupabaseClient,
  email: string,
  partnerEmail: string,
  opts?: { adopt?: boolean; log?: (m: string) => void },
): Promise<{ userId: string; partnerId: string; created: boolean; noteIds: string[]; sharedNoteId: string; shortcode: string }>;
export function pickReviewAccounts(list: string | undefined | null): { main: string; partner: string } | null;
export function maskEmail(email: string): string;
