// Supabase Realtime for the signed-in account's notes (postgres_changes, as
// the web's use-notes-sync). Foreground only: the socket closes when the app
// is suspended, and the provider reconciles on every return to the foreground.
import { supabaseToCombi, type CombinedNote } from "@justnoted/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export function subscribeAccountNotes(
  supabase: SupabaseClient,
  userId: string,
  onNote: (note: CombinedNote | null, removedId?: string, opts?: { partial?: boolean }) => void,
): () => void {
  const channel = supabase
    .channel(`jn-mobile-notes-${userId}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "notes", filter: `author=eq.${userId}` },
      (payload) => {
        try {
          if (payload.eventType === "DELETE") {
            const id = (payload.old as { id?: string } | null)?.id;
            if (id) onNote(null, id);
            return;
          }
          // An UPDATE leaves out unchanged large columns (a long body) unless
          // the table has REPLICA IDENTITY FULL: a row without `content` is
          // partial, and must never be taken for a note with an empty body.
          const row = (payload.new ?? {}) as Record<string, unknown>;
          const partial = !("content" in row) || row.content === undefined;
          onNote(supabaseToCombi(row as never), undefined, { partial });
        } catch {
          // a malformed row; the next poll catches up
        }
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
