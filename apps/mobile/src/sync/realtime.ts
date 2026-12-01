// Supabase Realtime for the signed-in account's notes (postgres_changes, as
// the web's use-notes-sync). Foreground only: the socket closes when the app
// is suspended, and the provider reconciles on every return to the foreground.
import { supabaseToCombi, type CombinedNote } from "@justnoted/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export function subscribeAccountNotes(
  supabase: SupabaseClient,
  userId: string,
  onNote: (note: CombinedNote | null, removedId?: string) => void,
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
          onNote(supabaseToCombi(payload.new as never));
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
