"use client";

import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { createClient } from "@/utils/supabase/client";
import { YjsRealtimeProvider, type RealtimeLike } from "@justnoted/editor-web/yjs-provider";

/**
 * The website's Yjs provider: the shared one (packages/editor-web, also used
 * by the app's WebView editor) on the browser's Supabase client.
 */
export class SupabaseYjsProvider extends YjsRealtimeProvider {
  constructor(roomKey: string, doc: Y.Doc, awareness: Awareness) {
    super(roomKey, doc, awareness, createClient() as unknown as RealtimeLike);
  }
}
