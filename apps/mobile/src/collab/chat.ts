// Collab chat for a note (milestone e): the web's use-note-chat /
// use-chat-unread. Messages come from GET /api/v1/notes/:id/chat (the web's
// chatActions: participants only, `canSend` false once the owner's plan
// lapses), then a Realtime postgres_changes subscription on the note's
// messages (scoped by RLS to the note's participants) reloads on any insert,
// edit or delete. While the chat is open it's marked read as messages arrive;
// while it's closed the unread count drives the badge.
//
// Attachments (sendAttachment): ask the server for an upload URL, PUT the
// file there, then post the message: the web's two steps.
import type { ChatMessage } from "@justnoted/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { accountClient } from "@/lib/supabase";
import { accountApi } from "@/sync/api";
import { chatErrorText } from "./chat-rules";

function useLiveReload(accountId: string | null, noteId: string | null, enabled: boolean, reload: () => void, tag: string) {
  useEffect(() => {
    if (!accountId || !noteId || !enabled) return;
    const sb = accountClient(accountId);
    const channel = sb
      .channel(`${tag}:${noteId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "note_chat_messages", filter: `note_id=eq.${noteId}` }, () => reload())
      .subscribe();
    const sub = AppState.addEventListener("change", (s) => s === "active" && reload());
    return () => {
      sub.remove();
      void sb.removeChannel(channel);
    };
  }, [accountId, noteId, enabled, reload, tag]);
}

/** Is there a chat for this note (I take part, and it's shared), and how many unread. */
export function useChatBadge(accountId: string | null, noteId: string | null, chatOpen: boolean, online: boolean) {
  const [state, setState] = useState<{ noteId: string | null; available: boolean; unread: number }>({ noteId: null, available: false, unread: 0 });
  const refresh = useCallback(() => {
    if (!accountId || !noteId) return;
    void accountApi(accountId)
      .chat.unread(noteId)
      .then((r) => {
        if (r.ok) setState({ noteId, available: r.available, unread: r.unread ?? 0 });
      });
  }, [accountId, noteId]);
  useEffect(() => {
    setState((s) => (s.noteId === noteId ? s : { noteId, available: false, unread: 0 }));
    if (online) refresh();
  }, [refresh, noteId, online, chatOpen]);
  useLiveReload(accountId, noteId, state.available && !chatOpen, refresh, "note_chat_unread");
  const cur = state.noteId === noteId ? state : { available: false, unread: 0 };
  return { available: cur.available, unread: chatOpen ? 0 : cur.unread, refresh };
}

/** The open chat: messages, whether I can send, and a reload. */
export function useNoteChat(accountId: string | null, noteId: string | null, open: boolean) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [canSend, setCanSend] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteRef = useRef(noteId);
  noteRef.current = noteId;

  const reload = useCallback(async () => {
    const id = noteRef.current;
    if (!accountId || !id) return;
    const r = await accountApi(accountId).chat.list(id);
    if (noteRef.current !== id) return;
    if (r.ok) {
      setMessages(r.messages ?? []);
      setCanSend(!!r.canSend);
      setError(null);
    } else setError(chatErrorText(r, "Couldn't load the chat."));
  }, [accountId]);

  useEffect(() => {
    setMessages([]);
    setCanSend(false);
    setError(null);
    if (!open || !noteId) return;
    setLoading(true);
    void reload().finally(() => setLoading(false));
  }, [open, noteId, reload]);
  useLiveReload(accountId, noteId, open, () => void reload(), "note_chat");

  // Read up to now whenever messages arrive while it's open (the web's markChatRead).
  useEffect(() => {
    if (!open || !noteId || !accountId || loading) return;
    void accountApi(accountId).chat.markRead(noteId);
  }, [open, noteId, accountId, loading, messages.length]);

  return { messages, canSend, loading, error, reload };
}

export { sendAttachment } from "./chat-upload";
