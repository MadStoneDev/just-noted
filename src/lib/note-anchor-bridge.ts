// Bridges the collaborative editor and the chat panel (siblings that don't share
// a tree) by roomKey (= note id). The collab editor registers an anchor API;
// the chat panel captures the current selection as an anchor and scrolls to a
// message's anchor. Yjs RELATIVE positions survive concurrent edits; the stored
// quote is the fallback shown when a position can no longer be resolved.

export interface NoteAnchor {
  relStart: string; // base64 Yjs relative position
  relEnd: string;
  quote: string; // fallback text
}

export interface AnchorApi {
  /** The current editor selection as an anchor, or null (no/empty selection). */
  capture: () => NoteAnchor | null;
  /** Resolve + scroll/flash the anchor; false when it can't be resolved. */
  scrollTo: (anchor: NoteAnchor) => boolean;
}

const registry = new Map<string, AnchorApi>();
const waiting = new Map<string, Set<(api: AnchorApi) => void>>();

export function registerAnchorApi(roomKey: string, api: AnchorApi): () => void {
  registry.set(roomKey, api);
  const w = waiting.get(roomKey);
  if (w) {
    waiting.delete(roomKey);
    w.forEach((resolve) => resolve(api));
  }
  return () => {
    if (registry.get(roomKey) === api) registry.delete(roomKey);
  };
}

export function getAnchorApi(roomKey: string): AnchorApi | null {
  return registry.get(roomKey) ?? null;
}

/**
 * The anchor API once the note's live editor has bound its doc (it registers
 * only then), or null after `timeoutMs`. A quote tapped just after the note
 * opened (the doc still loading) waits for it instead of failing.
 */
export function whenAnchorApi(roomKey: string, timeoutMs: number): Promise<AnchorApi | null> {
  const now = registry.get(roomKey);
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    let done = false;
    const finish = (api: AnchorApi | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      waiting.get(roomKey)?.delete(onApi);
      resolve(api);
    };
    const onApi = (api: AnchorApi) => finish(api);
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (!waiting.has(roomKey)) waiting.set(roomKey, new Set());
    waiting.get(roomKey)!.add(onApi);
  });
}

/**
 * Jump to a chat quote: wait (up to `waitMs`) for the live editor, then
 * resolve it. A just-bound editor may need a moment to map the doc, so a miss
 * is retried briefly before it counts as "the quoted text has changed".
 */
export async function jumpToAnchor(roomKey: string, anchor: NoteAnchor, waitMs = 10_000, settleMs = 1_000): Promise<boolean> {
  const api = await whenAnchorApi(roomKey, waitMs);
  if (!api) return false;
  const until = Date.now() + settleMs;
  for (;;) {
    const cur = registry.get(roomKey) ?? api;
    if (cur.scrollTo(anchor)) return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
}
