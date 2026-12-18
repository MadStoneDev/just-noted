import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMIT_MS } from "./speak-rules";
import { SETTLE_MS, SpeakSession, type Recogniser, type RecogniserEvent, type SessionState } from "./speak-session";

class Fake implements Recogniser {
  calls: string[] = [];
  on: ((e: RecogniserEvent) => void) | null = null;
  /** Answers start with `start`, and stop with `end`, as a working phone does. */
  auto = true;
  /** What stop() settles first. */
  lastWords: string | null = null;
  start(language: string) {
    this.calls.push(`start ${language}`);
    if (this.auto) this.on?.({ type: "start" });
  }
  stop() {
    this.calls.push("stop");
    if (!this.auto) return;
    if (this.lastWords) this.on?.({ type: "result", transcript: this.lastWords, isFinal: true });
    this.on?.({ type: "end" });
  }
  abort() {
    this.calls.push("abort");
  }
  listen(on: (e: RecogniserEvent) => void) {
    this.on = on;
    return () => void (this.on = null);
  }
  say(transcript: string, isFinal = false) {
    this.on?.({ type: "result", transcript, isFinal });
  }
  starts() {
    return this.calls.filter((c) => c.startsWith("start")).length;
  }
}

function session(languages = ["en-AU"], platform: "ios" | "android" = "ios") {
  const r = new Fake();
  const done: [string, string][] = [];
  const states: SessionState[] = [];
  const s = new SpeakSession({ recogniser: r, languages, platform, onChange: (x) => states.push(x), onDone: (t, by) => done.push([t, by]) });
  return { r, s, done, states };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("SpeakSession", () => {
  it("shows the words live and hands them over on Stop, last words included", () => {
    const { r, s, done } = session();
    s.start();
    expect(s.snapshot.phase).toBe("listening");
    r.say("buy mil");
    expect(s.snapshot.text).toBe("buy mil");
    r.lastWords = "Buy milk.";
    s.finish();
    expect(done).toEqual([["Buy milk.", "stop"]]);
    expect(s.snapshot.phase).toBe("done");
    expect(r.on).toBeNull();
  });

  it("stops itself at 5:00 and keeps the words, even if the recogniser never answers", () => {
    const { r, s, done } = session();
    s.start();
    r.say("a long story");
    vi.advanceTimersByTime(LIMIT_MS - 1000);
    expect(done).toEqual([]);
    r.auto = false;
    vi.advanceTimersByTime(1000);
    expect(s.snapshot).toMatchObject({ phase: "finishing", elapsedMs: LIMIT_MS });
    vi.advanceTimersByTime(SETTLE_MS);
    expect(done).toEqual([["a long story", "limit"]]);
    expect(r.calls.at(-1)).toBe("abort");
  });

  it("Pause turns the microphone off and stops the clock; Resume carries on with the words", () => {
    const { r, s, done } = session();
    s.start();
    r.say("first");
    vi.advanceTimersByTime(10_000);
    r.lastWords = "First.";
    s.pause();
    expect(r.calls.at(-1)).toBe("stop");
    expect(s.snapshot).toMatchObject({ phase: "paused", text: "First.", pausedBy: null });
    vi.advanceTimersByTime(60_000);
    expect(r.starts()).toBe(1);
    s.resume();
    expect(s.snapshot.phase).toBe("listening");
    vi.advanceTimersByTime(5_000);
    expect(s.snapshot.elapsedMs).toBe(15_000);
    r.lastWords = "Second.";
    s.finish();
    expect(done).toEqual([["First. Second.", "stop"]]);
  });

  it("Resume before the recogniser has finished pausing waits for it", () => {
    const { r, s } = session();
    s.start();
    r.say("one");
    r.auto = false;
    s.pause();
    s.resume();
    expect(r.starts()).toBe(1);
    r.say("One.", true);
    r.on?.({ type: "end" });
    vi.advanceTimersByTime(300);
    expect(r.starts()).toBe(2);
    expect(s.snapshot.text).toBe("One.");
  });

  it("Stop while paused saves straight away", () => {
    const { r, s, done } = session();
    s.start();
    r.say("words", true);
    s.pause();
    s.finish();
    expect(done).toEqual([["words", "stop"]]);
  });

  it("a recogniser that stops by itself is started again, words kept", () => {
    const { r, s } = session();
    s.start();
    r.say("before the silence");
    vi.advanceTimersByTime(5000);
    r.on?.({ type: "error", code: "no-speech", message: "" });
    r.on?.({ type: "end" });
    vi.advanceTimersByTime(300);
    expect(r.starts()).toBe(2);
    r.say("after it");
    expect(s.snapshot.text).toBe("before the silence after it");
  });

  it("one that can't start gives up after a few tries and says so", () => {
    const { r, s, states } = session();
    r.auto = false;
    s.start();
    for (let i = 0; i < 10; i++) {
      r.on?.({ type: "error", code: "busy", message: "" });
      vi.advanceTimersByTime(2000);
    }
    expect(r.starts()).toBeLessThanOrEqual(5);
    expect(states.at(-1)).toMatchObject({ phase: "problem", problem: { kind: "microphone" } });
  });

  it("a language without an on-device model: the next is tried, then it says so", () => {
    const { r, s } = session(["fr-CA", "en-AU"]);
    r.auto = false;
    s.start();
    const noModel = { type: "error", code: "not-allowed", message: "On-device recognition is unavailable for this locale." } as const;
    r.on?.(noModel);
    vi.advanceTimersByTime(300);
    expect(r.calls).toContain("start en-AU");
    expect(s.snapshot.language).toBe("en-AU");
    r.on?.(noModel);
    expect(s.snapshot).toMatchObject({ phase: "problem", problem: { kind: "unsupported" } });
  });

  it("Android: a missing language pack is offered as a download", () => {
    const { r, s } = session(["en-AU"], "android");
    r.auto = false;
    s.start();
    r.on?.({ type: "error", code: "language-not-supported", message: "" });
    expect(s.snapshot.problem).toEqual({ kind: "download", language: "en-AU" });
  });

  it("a phone call pauses it with the words kept; it can go on or be saved", () => {
    const { r, s, done } = session();
    s.start();
    r.say("half a thought");
    r.on?.({ type: "error", code: "interrupted", message: "" });
    expect(s.snapshot).toMatchObject({ phase: "paused", pausedBy: "interruption", text: "half a thought" });
    s.finish();
    expect(done).toEqual([["half a thought", "stop"]]);
  });

  it("permission taken away mid-way never loses the words", () => {
    const { r, s, done } = session();
    s.start();
    r.say("important");
    r.on?.({ type: "error", code: "not-allowed", message: "Permission" });
    expect(s.snapshot.phase).toBe("paused");
    s.finish();
    expect(done).toEqual([["important", "stop"]]);
  });

  it("refused permission and dictation off are told apart", () => {
    const a = session();
    a.r.auto = false;
    a.s.start();
    a.r.on?.({ type: "error", code: "not-allowed", message: "Permission" });
    expect(a.s.snapshot.problem).toEqual({ kind: "denied" });
    const b = session();
    b.r.auto = false;
    b.s.start();
    b.r.on?.({ type: "error", code: "service-not-allowed", message: "Siri and Dictation are disabled" });
    expect(b.s.snapshot.problem).toEqual({ kind: "dictationOff" });
  });

  it("nothing said: no empty note", () => {
    const { s, done } = session();
    s.start();
    s.finish();
    expect(done).toEqual([]);
    expect(s.snapshot.problem).toEqual({ kind: "nothingHeard" });
  });

  it("Cancel turns the microphone off and saves nothing, whatever arrives after", () => {
    const { r, s, done } = session();
    s.start();
    const late = r.on!;
    r.say("never mind");
    s.cancel();
    expect(r.calls.at(-1)).toBe("abort");
    late({ type: "result", transcript: "never mind", isFinal: true });
    late({ type: "end" });
    vi.advanceTimersByTime(LIMIT_MS);
    expect(done).toEqual([]);
    expect(r.starts()).toBe(1);
  });

  it("the meter moves with the volume, and with words where the phone reports no volume", () => {
    const { r, s } = session();
    s.start();
    r.on?.({ type: "volume", value: 8 });
    expect(s.snapshot.levels.at(-1)).toBeCloseTo(0.8);
    vi.advanceTimersByTime(2000);
    r.say("hello");
    expect(s.snapshot.levels.at(-1)).toBe(0.5);
  });
});
