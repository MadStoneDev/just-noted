// Whether the server's live channels are private (presence:<noteId> and the
// live-editing yjs:<noteId>): the web's NEXT_PUBLIC_PRIVATE_REALTIME, read
// from GET /api/v1/config. The app must join exactly as the web does, or the
// two end up in different channels. Remembered per account on the phone, so
// a note opened offline (or before the answer comes) joins the same way as
// last time; re-read whenever the app comes online.

import { useEffect, useState } from "react";
import { accountApi } from "@/sync/api";
import { useNotes } from "@/sync/notes-provider";
import { privateFromConfig } from "./presence-rules";

export const PRIVATE_REALTIME_KEY = "realtime:private";


export function usePrivateRealtime(accountId: string | null): boolean {
  const notes = useNotes();
  const read = () => (accountId ? notes.getSpaceMeta(accountId, PRIVATE_REALTIME_KEY) === "1" : false);
  const [priv, setPriv] = useState(read);
  useEffect(() => {
    setPriv(read());
    if (!accountId || !notes.online) return;
    let live = true;
    void accountApi(accountId)
      .config()
      .then((r) => {
        if (!live || !r.ok) return;
        const on = privateFromConfig(r);
        notes.setSpaceMeta(accountId, PRIVATE_REALTIME_KEY, on ? "1" : "0");
        setPriv(on);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, notes.online]);
  return priv;
}
