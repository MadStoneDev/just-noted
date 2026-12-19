import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMIT_MS, limitWarning, WARN_MS } from "./speak-rules";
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

  // ── One sentence, once (0.5.16 wrote it twice) ──

  const S = "Pick up the kids at three.";
  it("the final sent before the pause comes again on Stop: there once", () => {
    const { r, s, done } = session();
    s.start();
    r.say("pick up the kids");
    r.say(S, true);
    vi.advanceTimersByTime(4000);
    r.lastWords = "Pick up the kids, at three";
    s.finish();
    expect(done).toEqual([["Pick up the kids, at three", "stop"]]);
  });

  it("…and on Pause, and once more after Resume: there once, the next words after it", () => {
    const { r, s, done } = session();
    s.start();
    r.say("pick up");
    r.say(S, true);
    r.lastWords = S;
    s.pause();
    s.resume();
    r.say(S, true);
    r.say("then");
    r.lastWords = "Then go home.";
    s.finish();
    expect(done).toEqual([[`${S} Then go home.`, "stop"]]);
  });

  it("stops by itself in a silence with only a guess, and its final turns up after the restart: there once", () => {
    const { r, s } = session();
    s.start();
    r.say("pick up the kids at three");
    vi.advanceTimersByTime(5000);
    r.on?.({ type: "error", code: "no-speech", message: "" });
    r.say(S, true); // between two runs
    r.auto = false;
    vi.advanceTimersByTime(300);
    expect(r.starts()).toBe(2);
    r.say(S, true); // before the new run has started
    expect(s.snapshot.text).toBe("pick up the kids at three");
    r.on?.({ type: "start" });
    r.say(S, true); // and after
    expect(s.snapshot.text).toBe(S);
    r.say("then");
    expect(s.snapshot.text).toBe(`${S} then`);
  });

  it("many silences, a restart after each: every sentence once, in order", () => {
    const { r, s, done } = session();
    s.start();
    const said = ["First we call the plumber.", "Then we buy the paint.", "The blue one, not the green one.", "Last of all we clean up."];
    for (const line of said) {
      for (let n = 1; n < line.split(" ").length; n++) r.say(line.toLowerCase().split(" ").slice(0, n).join(" "));
      r.say(line, true);
      vi.advanceTimersByTime(6000);
      r.say(line, true);
      r.on?.({ type: "end" });
      vi.advanceTimersByTime(300);
    }
    s.finish();
    expect(done).toEqual([[said.join(" "), "stop"]]);
  });

  it("results that say which audio they're for: exact, across a restart too", () => {
    const { r, s, done } = session();
    s.start();
    r.on?.({ type: "result", transcript: "Yes it is.", isFinal: true, from: 0, to: 1 });
    r.on?.({ type: "result", transcript: "Yes it is.", isFinal: true, from: 0, to: 1 });
    r.on?.({ type: "result", transcript: "Yes it is.", isFinal: true, from: 1, to: 2 });
    r.on?.({ type: "end" });
    vi.advanceTimersByTime(300);
    r.on?.({ type: "result", transcript: "Good.", isFinal: true, from: 0, to: 0.8 });
    s.finish();
    expect(done).toEqual([["Yes it is. Yes it is. Good.", "stop"]]);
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

  // ── The microphone never outlives the session (review #2) ──

  /** A phone whose microphone is on from start() until it says it ended, or abort(). */
  function silentStarter() {
    const x = session();
    x.r.auto = false;
    let on = false;
    const { start, abort } = { start: x.r.start.bind(x.r), abort: x.r.abort.bind(x.r) };
    x.r.start = (l) => ((on = true), start(l));
    x.r.abort = () => ((on = false), abort());
    return { ...x, micOn: () => on };
  }

  it("an attempt that never says it started is aborted before the next one", () => {
    const { r, s, micOn } = silentStarter();
    s.start();
    expect(micOn()).toBe(true);
    vi.advanceTimersByTime(8000);
    expect(r.calls).toEqual(["start en-AU", "abort"]);
    expect(micOn()).toBe(false);
    r.on?.({ type: "end" });
    vi.advanceTimersByTime(1000);
    expect(r.starts()).toBe(2);
  });

  it("every attempt timing out: one abort each, the microphone off, and it says so", () => {
    const { r, s, micOn, states } = silentStarter();
    s.start();
    vi.advanceTimersByTime(120_000);
    expect(r.starts()).toBe(4);
    expect(r.calls.filter((c) => c === "abort").length).toBeGreaterThanOrEqual(4);
    expect(micOn()).toBe(false);
    expect(r.on).toBeNull();
    expect(states.at(-1)).toMatchObject({ phase: "problem", problem: { kind: "microphone" } });
  });

  it("Cancel at any moment of the retries leaves the microphone off and starts nothing more", () => {
    for (const at of [0, 4000, 8000, 8100, 10_600, 11_000, 19_000, 25_000, 40_000]) {
      const { r, s, micOn } = silentStarter();
      s.start();
      vi.advanceTimersByTime(at);
      s.cancel();
      const starts = r.starts();
      expect(r.calls.at(-1), `${at} ms`).toBe("abort");
      expect(micOn(), `${at} ms`).toBe(false);
      vi.advanceTimersByTime(LIMIT_MS);
      expect(r.starts(), `${at} ms`).toBe(starts);
    }
  });

  it("Cancel while waiting to start again after an error aborts too", () => {
    const { r, s } = session();
    s.start();
    r.on?.({ type: "error", code: "no-speech", message: "" });
    s.cancel();
    expect(r.calls.at(-1)).toBe("abort");
    vi.advanceTimersByTime(5000);
    expect(r.starts()).toBe(1);
  });

  it("late callbacks of an aborted attempt don't count", () => {
    const { r, s } = silentStarter();
    s.start();
    vi.advanceTimersByTime(8000);
    r.on?.({ type: "start" });
    r.say("from the dead attempt", true);
    r.on?.({ type: "error", code: "audio-capture", message: "" });
    expect(s.snapshot).toMatchObject({ phase: "starting", text: "" });
    r.on?.({ type: "end" });
    vi.advanceTimersByTime(1000);
    r.on?.({ type: "end" }); // the old one again, after the new start
    r.on?.({ type: "start" });
    expect(s.snapshot.phase).toBe("listening");
  });

  it("leaving the app aborts at once and keeps the words", () => {
    const { r, s, done } = session();
    s.start();
    r.say("so far");
    r.auto = false;
    s.interrupt();
    expect(r.calls.at(-1)).toBe("abort");
    expect(s.snapshot).toMatchObject({ phase: "paused", pausedBy: "interruption", text: "so far" });
    s.finish();
    expect(done).toEqual([["so far", "stop"]]);
  });

  it("leaving the app while Stop waits for the last words: cut off and saved", () => {
    const { r, s, done } = session();
    s.start();
    r.say("nearly done");
    r.auto = false;
    s.finish();
    s.interrupt();
    expect(r.calls.at(-1)).toBe("abort");
    expect(done).toEqual([["nearly done", "stop"]]);
  });

  // ── Permission taken away mid-way (review #6) ──

  it("says why it paused when Settings can put it right, and goes on with the same words and time", () => {
    const { r, s } = session();
    s.start();
    r.say("half");
    vi.advanceTimersByTime(10_000);
    r.on?.({ type: "error", code: "not-allowed", message: "Permission" });
    expect(s.snapshot).toMatchObject({ phase: "paused", pausedBy: "denied", text: "half" });
    s.blocked(null);
    expect(s.snapshot.pausedBy).toBe("interruption");
    s.resume();
    vi.advanceTimersByTime(3000);
    r.on?.({ type: "start" });
    vi.advanceTimersByTime(5000);
    expect(s.snapshot.text).toBe("half");
    expect(s.snapshot.elapsedMs).toBeGreaterThanOrEqual(15_000);
    expect(s.snapshot.elapsedMs).toBeLessThan(19_000);
  });

  it("dictation switched off mid-way is told apart", () => {
    const { r, s } = session();
    s.start();
    r.say("half");
    r.on?.({ type: "error", code: "service-not-allowed", message: "Siri and Dictation are disabled" });
    expect(s.snapshot.pausedBy).toBe("dictationOff");
  });

  // ── The phone's clock changing (review #9) ──

  it.each([-3_600_000, 3_600_000])("the phone's clock jumping %i ms changes nothing, across a pause and a restart", (jump) => {
    const { r, s, done } = session();
    s.start();
    r.say("a long story");
    vi.advanceTimersByTime(60_000);
    vi.setSystemTime(Date.now() + jump);
    vi.advanceTimersByTime(1000);
    expect(s.snapshot.elapsedMs).toBe(61_000);
    s.pause();
    vi.setSystemTime(Date.now() + jump);
    vi.advanceTimersByTime(30_000);
    s.resume();
    vi.advanceTimersByTime(60_000);
    r.on?.({ type: "end" }); // stops by itself; started again after 200 ms
    vi.setSystemTime(Date.now() + jump);
    vi.advanceTimersByTime(WARN_MS - 121_000 - 1000);
    expect(limitWarning(s.snapshot.elapsedMs)).toBeNull();
    vi.advanceTimersByTime(1600);
    expect(limitWarning(s.snapshot.elapsedMs)).not.toBeNull();
    expect(done).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(done).toEqual([["a long story", "limit"]]);
  });
});
