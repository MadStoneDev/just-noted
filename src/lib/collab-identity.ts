import { colorForUser } from "@justnoted/core/collab-people";

/** Just the calls this needs from a Supabase client (the browser one). */
export interface IdentityClient {
  auth: { getUser(): Promise<{ data: { user: { id: string } | null } }> };
  from(table: "authors"): {
    select(cols: "username"): {
      eq(col: "id", id: string): { maybeSingle(): PromiseLike<{ data: { username?: string | null } | null }> };
    };
  };
}

export interface CollabIdentity {
  /** The signed-in account's id (what presence, the app and colours key on). */
  id: string;
  /** Their username: the name on their live caret. */
  name: string;
  /** Their colour, the same on the web and in the app (packages/core). */
  color: string;
}

/**
 * Who you are in a live note: your caret's name and colour, from the signed-in
 * account. Never from the notes store's userId: that is this browser's local
 * id (notes_user_id, the guest tier's), not the account, so the owner's caret
 * read "Someone" in another person's colour (0.5.9). Null when signed out.
 */
export async function collabIdentity(supabase: IdentityClient): Promise<CollabIdentity | null> {
  const { data } = await supabase.auth.getUser();
  const id = data?.user?.id;
  if (!id) return null;
  let name: string | null = null;
  try {
    const { data: a } = await supabase.from("authors").select("username").eq("id", id).maybeSingle();
    name = a?.username || null;
  } catch {}
  return { id, name: name || "Someone", color: colorForUser(id) };
}
