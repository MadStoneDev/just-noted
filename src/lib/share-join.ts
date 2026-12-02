// Joining a note through a "Can edit" link (as Google Docs does): a signed-in
// visitor who opens the link and isn't on the share list yet is added to it as
// an editor. That's what lets them edit live: the private live-editing channel
// (migration 20261203000001) only admits people on the list. Called from the
// one place the web's shared-note page and the app's /api/v1/shared/:shortcode
// both open a share (sharing.ts getByShortcode), after every access check.
//
// Not for: anonymous visitors (anonymous editing stays off), view links, the
// owner, someone already on the list, or an owner without a collaboration plan.
// The owner's editor cap applies as when they add someone: at the cap, the
// visitor still edits through the link as before (merged on save), just not live.

type Svc = {
  from: (table: string) => any;
};

export type JoinResult = "joined" | "already" | "not-eligible" | "at-cap" | "error";

export async function joinViaEditLink(
  svc: Svc,
  input: {
    shareId: string;
    userId: string | null;
    ownerId: string;
    linkPermission: string;
    /** The owner's plan allows editing together, and how many named editors (-1: no limit). */
    allowance: { canCollaborate: boolean; maxCollaborators: number };
  },
): Promise<JoinResult> {
  const { shareId, userId, ownerId, linkPermission, allowance } = input;
  if (!userId || userId === ownerId || linkPermission !== "edit" || !allowance.canCollaborate) return "not-eligible";
  try {
    const { data: rows } = await svc.from("shared_notes_readers").select("id, reader_id, role").eq("shared_note", shareId);
    const readers = (rows ?? []) as { id: string; reader_id: string; role: string }[];
    if (readers.some((r) => r.reader_id === userId)) return "already";
    const editors = readers.filter((r) => r.role === "edit").length;
    if (allowance.maxCollaborators >= 0 && editors >= allowance.maxCollaborators) return "at-cap";

    const { data: author } = await svc.from("authors").select("username").eq("id", userId).maybeSingle();
    const username = (author as { username?: string } | null)?.username;
    if (!username) return "not-eligible";
    const { error } = await svc
      .from("shared_notes_readers")
      .insert({ shared_note: shareId, reader_id: userId, reader_username: username, role: "edit" });
    if (error) return "error";

    // Two opens at once could both insert: keep the earliest row.
    const { data: mine } = await svc
      .from("shared_notes_readers")
      .select("id, created_at")
      .eq("shared_note", shareId)
      .eq("reader_id", userId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    const extra = ((mine ?? []) as { id: string }[]).slice(1).map((r) => r.id);
    if (extra.length) await svc.from("shared_notes_readers").delete().in("id", extra);
    return "joined";
  } catch {
    return "error";
  }
}
