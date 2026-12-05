// A note's title, kept in step live between everyone in its collaboration room
// (the website's editors, the app's WebView editor). The body syncs through
// the Yjs doc; the title isn't in the doc, so without this a rename only
// reached the others on their next fetch, and a collaborator's next body save
// (which carried the title it opened with) put the old title back.
//
// It rides on the same channel as the doc (yjs:<noteId>, YjsRealtimeProvider:
// a "title" broadcast), so the same people may send it (editors) and see it
// (the owner and the people it's shared with). It isn't stored: the person who
// renames saves the title as before, and a late joiner opens with the saved
// title, then takes any newer one from a peer's state on its sync request.
//
// Last writer wins, ordered by a counter (a Lamport clock: a rename counts one
// past the highest it has seen) and, on a tie, the higher client id, so every
// client settles on the same title whatever order the messages arrive in. A
// title loaded from the server starts at 0 and is never sent: only renames
// made during the session travel.

export interface TitleState {
  title: string;
  /** 0: as loaded (never sent); each rename counts one past the highest seen. */
  n: number;
  /** The renaming client's id (its Yjs doc clientID); breaks ties. */
  by: number;
}

/** Does `incoming` win over `current`? */
export function titleWins(current: TitleState, incoming: TitleState): boolean {
  if (incoming.n !== current.n) return incoming.n > current.n;
  return incoming.by > current.by;
}

/** A well-formed TitleState from a broadcast payload, or null. */
export function parseTitleState(p: unknown): TitleState | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.title !== "string" || typeof o.n !== "number" || typeof o.by !== "number") return null;
  if (!Number.isFinite(o.n) || o.n < 1 || !Number.isFinite(o.by)) return null;
  return { title: o.title.slice(0, 500), n: Math.floor(o.n), by: o.by };
}

export class TitleSync {
  private state: TitleState;
  /** Set by the provider while attached: sends a state to the room. */
  private sender: ((s: TitleState) => void) | null = null;
  private clientId = 0;

  constructor(
    initialTitle: string,
    /** Another client's rename won: show this title (don't save it: they do). */
    private readonly onRemote: (title: string) => void,
  ) {
    this.state = { title: initialTitle, n: 0, by: 0 };
  }

  get title(): string {
    return this.state.title;
  }

  /** The state to share with a (re)joining peer; null when nothing was renamed this session. */
  get shareable(): TitleState | null {
    return this.state.n > 0 ? { ...this.state } : null;
  }

  /** The provider joins: from now on renames go to the room. Sends one made before it joined. */
  attach(clientId: number, send: (s: TitleState) => void): void {
    this.clientId = clientId;
    this.sender = send;
    if (this.state.n > 0) {
      // A rename made before the room was joined carries this client's id now.
      if (this.state.by === 0) this.state = { ...this.state, by: clientId };
      send({ ...this.state });
    }
  }

  detach(): void {
    this.sender = null;
  }

  /** This person renamed the note (every keystroke in the title is fine). */
  local(title: string): void {
    if (title === this.state.title) return;
    this.state = { title, n: this.state.n + 1, by: this.clientId };
    this.sender?.({ ...this.state });
  }

  /**
   * The saved title changed under us (a refetch, a store update) with no
   * rename in this session to compare: take it as the starting point.
   */
  loaded(title: string): void {
    if (this.state.n === 0) this.state = { title, n: 0, by: 0 };
  }

  /** A peer's title state arrived. */
  receive(incoming: TitleState): void {
    if (!titleWins(this.state, incoming)) return;
    const changed = incoming.title !== this.state.title;
    this.state = { ...incoming };
    if (changed) this.onRemote(incoming.title);
  }
}
