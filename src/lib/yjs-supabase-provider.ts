"use client";

import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { createClient } from "@/utils/supabase/client";
import { YjsRealtimeProvider, type RealtimeLike } from "@justnoted/editor-web/yjs-provider";

// Private live-editing channels (migration 20261203000001): on with the same
// flag as private presence (src/hooks/use-presence.ts); the app reads it from
// GET /api/v1/config, so both join the same channel.
const PRIVATE_REALTIME = process.env.NEXT_PUBLIC_PRIVATE_REALTIME === "1";

/**
 * The website's Yjs provider: the shared one (packages/editor-web, also used
 * by the app's WebView editor) on the browser's Supabase client. Private: the
 * socket carries the user's access token before joining, so Realtime's RLS
 * sees who they are.
 */
export class SupabaseYjsProvider extends YjsRealtimeProvider {
  constructor(roomKey: string, doc: Y.Doc, awareness: Awareness) {
    const supabase = createClient();
    super(roomKey, doc, awareness, supabase as unknown as RealtimeLike, {
      private: PRIVATE_REALTIME,
      beforeJoin: PRIVATE_REALTIME
        ? async () => {
            const { data } = await supabase.auth.getSession();
            await supabase.realtime.setAuth(data.session?.access_token ?? null);
          }
        : undefined,
    });
  }
}
