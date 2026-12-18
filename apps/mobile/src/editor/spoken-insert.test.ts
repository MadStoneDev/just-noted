import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ASK_MS, REPLACE_MS, SpokenInserts } from "./spoken-insert";

/** The editor page: messages are done in order; it can stall before doing them, or before its answers get out. */
class Page {
  text = "";
  stalled = false;
  holdAnswers = false;
  private inbox: Parameters<Page["receive"]>[0][] = [];
  private outbox: (() => void)[] = [];
  private answers = new Map<string, boolean>();
  inserts!: SpokenInserts;
  receive(m: { type: "insertText" | "cancelInsert"; requestId: string; noteId: string; text?: string }) {
    if (this.stalled) return void this.inbox.push(m);
    const known = this.answers.get(m.requestId);
    const ok = known ?? m.type === "insertText";
    if (known === undefined && ok) this.text += ` ${m.text}`;
    this.answers.set(m.requestId, ok);
    const post = () => this.inserts.answered(m.requestId, ok);
    if (this.holdAnswers) this.outbox.push(post);
    else post();
  }
  wake() {
    this.stalled = this.holdAnswers = false;
    this.inbox.splice(0).forEach((m) => this.receive(m));
    this.outbox.splice(0).forEach((f) => f());
  }
}

/** As the app does it: what can't go in is kept as a new note. */
function setup() {
  const page = new Page();
  const copies: string[] = [];
  const replacePage = vi.fn(() => inserts.pageGone());
  const inserts = new SpokenInserts({ send: (m) => page.receive(m), noteText: () => page.text, replacePage });
  page.inserts = inserts;
  const speak = async (text: string) => void ((await inserts.insert("n1", text)) || copies.push(text));
  return { page, copies, replacePage, inserts, speak };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("in the note: no copy", async () => {
  const { page, copies, speak } = setup();
  await speak("milk and eggs");
  expect(page.text).toContain("milk and eggs");
  expect(copies).toEqual([]);
});

it("done late (a stalled page): in the note once, and no copy", async () => {
  const { page, copies, replacePage, speak } = setup();
  page.stalled = true;
  void speak("milk and eggs");
  await pass(ASK_MS + 3000);
  expect(copies).toEqual([]);
  page.wake();
  await pass(60_000);
  expect(page.text).toBe(" milk and eggs");
  expect(copies).toEqual([]);
  expect(replacePage).not.toHaveBeenCalled();
});

it("done in time but answered late: in the note once, and no copy", async () => {
  const { page, copies, speak } = setup();
  page.holdAnswers = true;
  void speak("milk and eggs");
  await pass(ASK_MS + 3000);
  page.wake();
  await pass(60_000);
  expect(page.text).toBe(" milk and eggs");
  expect(copies).toEqual([]);
});

it("the request never reached the page: asking settles it, so it's a copy and never in the note", async () => {
  const { page, copies, inserts } = setup();
  const receive = page.receive.bind(page);
  page.receive = (m) => (m.type === "insertText" ? undefined : receive(m));
  void inserts.insert("n1", "lost").then((ok) => ok || copies.push("lost"));
  await pass(ASK_MS);
  expect(copies).toEqual(["lost"]);
  receive({ type: "insertText", requestId: "t1", noteId: "n1", text: "lost" });
  expect(page.text).toBe("");
});

it("stuck for good: the page is replaced, then the words are kept as a copy", async () => {
  const { page, copies, replacePage, speak } = setup();
  page.stalled = true;
  void speak("milk and eggs");
  await pass(ASK_MS + REPLACE_MS - 1);
  expect(copies).toEqual([]);
  await pass(1);
  expect(replacePage).toHaveBeenCalledTimes(1);
  expect(copies).toEqual(["milk and eggs"]);
});

it("the page died after the words reached the note: no copy, even if they were there before too", async () => {
  const { page, copies, inserts, speak } = setup();
  page.text = "Milk and eggs.";
  page.holdAnswers = true;
  void speak("milk and eggs");
  inserts.pageGone();
  await pass(0);
  expect(copies).toEqual([]);
});

it("the page died without doing it: kept, though the note already said the same", async () => {
  const { page, copies, inserts, speak } = setup();
  page.text = "Milk and eggs.";
  page.stalled = true;
  void speak("milk and eggs");
  inserts.pageGone();
  await pass(0);
  expect(copies).toEqual(["milk and eggs"]);
});
