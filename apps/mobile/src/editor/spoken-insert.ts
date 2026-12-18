// Spoken words on their way into the open note. The editor page can be slow to
// answer, and an unanswered request isn't a refused one: the words may still
// go in. So they're only given up (to be kept as a new note) once the editor
// has said no, or the page that had the request is gone for good. Pure, tested
// (spoken-insert.test.ts).

/** No answer by now: ask what became of it, and not to do it if it hasn't. */
export const ASK_MS = 5000;
/** Still nothing: the page is stuck. Replace it; then the words can't turn up later. */
export const REPLACE_MS = 10_000;

export interface SpokenInsertDeps {
  send(msg: { type: "insertText"; noteId: string; requestId: string; text: string } | { type: "cancelInsert"; noteId: string; requestId: string }): void;
  /** The note's text as the phone has it. */
  noteText(noteId: string): string;
  /** Throw the stuck editor page away and load a new one (then `pageGone` is called). */
  replacePage(): void;
}

interface Pending {
  noteId: string;
  text: string;
  before: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (inNote: boolean) => void;
}

export class SpokenInserts {
  private pending = new Map<string, Pending>();
  private seq = 0;
  constructor(private readonly deps: SpokenInsertDeps) {}

  /** True: the words are in the note. False: they aren't, and never will be. */
  insert(noteId: string, text: string): Promise<boolean> {
    const requestId = `t${++this.seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.ask(requestId), ASK_MS);
      this.pending.set(requestId, { noteId, text, before: this.deps.noteText(noteId), timer, resolve });
      this.deps.send({ type: "insertText", noteId, requestId, text });
    });
  }

  /** The editor's `textInserted`, however late. */
  answered(requestId: string, ok: boolean): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(requestId);
    p.resolve(ok);
  }

  /** The editor page is gone, with whatever it hadn't done. Did the words reach the note first? */
  pageGone(): void {
    for (const [id, p] of [...this.pending]) this.answered(id, count(this.deps.noteText(p.noteId), p.text) > count(p.before, p.text));
  }

  private ask(requestId: string): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    p.timer = setTimeout(() => {
      if (this.pending.has(requestId)) this.deps.replacePage();
    }, REPLACE_MS);
    // In order behind the insert, so its answer is final either way.
    this.deps.send({ type: "cancelInsert", noteId: p.noteId, requestId });
  }
}

/** Letters and digits only: the note has the words as Markdown (escapes, line breaks). */
const key = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function count(note: string, words: string): number {
  const w = key(words);
  return w ? key(note).split(w).length - 1 : 0;
}
