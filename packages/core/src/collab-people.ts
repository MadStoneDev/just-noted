// Collaboration, shared by the web and the app: each person's colour (their
// caret, presence avatar) and what a notification opens.

// Collaborator colours (pass on white; see 01-foundations). Assigned
// deterministically per user id so a person keeps their colour across
// sessions and devices: the web and the app give the same person the same one.
const PALETTE = ["#0FB8B0", "#E0723C", "#7C6FF0", "#D6478A", "#3DA35D", "#C9A227", "#3B82C4", "#B3311F"];

export function colorForUser(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

export interface NotificationRow {
  id: string;
  type: string;
  actor_id: string | null;
  note_id: string | null;
  data: any;
  read_at: string | null;
  created_at: string;
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string | null;
  isRead: boolean;
  createdAt: string;
  noteId: string | null;
}

/** Map a row to display fields. `data` carries actorName / noteTitle / shortcode. */
export function renderNotification(row: NotificationRow): NotificationView {
  const actor = (row.data?.actorName as string) || "Someone";
  const noteTitle = (row.data?.noteTitle as string) || "a note";
  const shortcode = row.data?.shortcode as string | undefined;
  const href = shortcode ? `/n/${shortcode}` : null;

  let title = "Notification";
  let body = "";
  switch (row.type) {
    case "shared_with_me":
      title = "Note shared with you";
      body = `${actor} shared “${noteTitle}” with you.`;
      break;
    case "edited_shared_note":
      title = "Shared note edited";
      body = `${actor} edited “${noteTitle}”.`;
      break;
    case "chat_message":
      title = "New message";
      body = `${actor} messaged in “${noteTitle}”.`;
      break;
    case "mention":
      title = "You were mentioned";
      body = `${actor} mentioned you in “${noteTitle}”.`;
      break;
  }
  return {
    id: row.id,
    type: row.type,
    title,
    body,
    href,
    isRead: !!row.read_at,
    createdAt: row.created_at,
    noteId: row.note_id,
  };
}

/** The share shortcode in a notification's link (`/n/<shortcode>`), or null. */
export function noteShortcodeFromHref(href: string | null): string | null {
  const m = href?.match(/^\/n\/([^/?#]+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

/**
 * What tapping a notification opens: one of my own notes in my editor (a
 * message on a note I shared), else the shared note by its link, as the web
 * does (its inbox opens /n/<shortcode> in the shell).
 */
export function notificationTarget(
  n: Pick<NotificationView, "href" | "noteId">,
  isMine: (noteId: string) => boolean,
): { kind: "own"; noteId: string } | { kind: "shared"; shortcode: string } | null {
  if (n.noteId && isMine(n.noteId)) return { kind: "own", noteId: n.noteId };
  const shortcode = noteShortcodeFromHref(n.href);
  return shortcode ? { kind: "shared", shortcode } : null;
}
