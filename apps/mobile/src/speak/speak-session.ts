// One go at "Speak a note": listening, pausing, the 5 minute limit, and above
// all keeping every word. Pure (the recogniser and the clock are passed in),
// so it's tested without a phone (speak-session.test.ts).
//
//  - A recogniser stops by itself now and then (silence, a hiccup). While the
//    person is still speaking their note it's started again; the words so far
//    are kept, once: what it sends again doesn't count twice (speak-rules.ts).
//  - Pause stops the recogniser (the microphone is off); Resume starts it.
//  - Stop waits for the last words to be settled, but never for long.
//  - Anything that ends it early (a phone call, the app going to the
//    background, the microphone taken) pauses with the words kept.
//  - However it ends, the recogniser is told to abort: the microphone never
//    outlives the session. An attempt that never said it started is aborted
//    too, and nothing it says afterwards counts.

import {
  errorMeaning,
  hearTimed,
  hearWords,
  LEVEL_BARS,
  levelOf,
  LIMIT_MS,
  NO_WORDS,
  pushLevel,
  settleWords,
  wordsText,
  type Problem,
  type Words,
} from "./speak-rules";

export type RecogniserEvent =
  | { type: "start" }
  /** from, to: the audio it's for, in seconds since the start, where the recogniser says. */
  | { type: "result"; transcript: string; isFinal: boolean; from?: number; to?: number }
  | { type: "volume"; value: number }
  | { type: "error"; code: string; message: string }
  | { type: "end" };

/** The phone's own recogniser (recogniser.ts). On-device only: that's the adapter's job, not a choice here. */
export interface Recogniser {
  start(language: string): void;
  stop(): void;
  abort(): void;
  /** Returns the unsubscribe. */
  listen(on: (e: RecogniserEvent) => void): () => void;
}

export interface SessionState {
  phase: "starting" | "listening" | "paused" | "finishing" | "done" | "problem";
  text: string;
  elapsedMs: number;
  levels: number[];
  language: string;
  problem: Problem | null;
  /** Why it's paused, when the person didn't pause it. */
  pausedBy: "interruption" | "microphone" | "denied" | "dictationOff" | null;
}

export interface SessionOptions {
  recogniser: Recogniser;
  /** In order: the next is tried when one isn't recognised on this phone. */
  languages: string[];
  platform: "ios" | "android";
  onChange: (s: SessionState) => void;
  /** Stop, or the limit: the words (never empty). Called once. */
  onDone: (text: string, by: "stop" | "limit") => void;
  /** Milliseconds that only ever go forward: never the phone's clock, which can be changed. */
  now?: () => number;
}

const TICK_MS = 200;
const RESTART_MS = 200;
/** How long Stop (or a Resume straight after Pause) waits for the recogniser to finish. */
export const SETTLE_MS = 2500;
/** Never starts, or ends this soon after, this many times in a row: it isn't going to work. */
const QUICK_END_MS = 1500;
const MAX_QUICK_ENDS = 4;
/** No sign of the recogniser starting by now: try again. */
const START_TIMEOUT_MS = 8000;

export class SpeakSession {
  private words: Words = NO_WORDS;
  private state: SessionState;
  /** Should it be listening? (Between a start and a pause / stop.) */
  private want = false;
  /** "aborting": cut off; only its end counts now (or no answer for SETTLE_MS). */
  private native: "idle" | "starting" | "running" | "stopping" | "aborting" = "idle";
  /** The recogniser has been asked to start at least once. */
  private started = false;
  private languageAt = 0;
  private spentMs = 0;
  private runningSince: number | null = null;
  private startedAt = 0;
  private quickEnds = 0;
  private heardSinceStart = false;
  private lastVolumeAt = -Infinity;
  private doneBy: "stop" | "limit" = "stop";
  private closed = false;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private timers: { restart?: ReturnType<typeof setTimeout>; settle?: ReturnType<typeof setTimeout>; start?: ReturnType<typeof setTimeout> } = {};
  private readonly unlisten: () => void;
  private readonly now: () => number;

  constructor(private readonly o: SessionOptions) {
    this.now = o.now ?? (() => performance.now());
    this.state = {
      phase: "starting",
      text: "",
      elapsedMs: 0,
      levels: new Array<number>(LEVEL_BARS).fill(0),
      language: o.languages[0],
      problem: null,
      pausedBy: null,
    };
    this.unlisten = o.recogniser.listen((e) => this.on(e));
  }

  get snapshot(): SessionState {
    return this.state;
  }

  start(): void {
    if (this.closed || this.want) return;
    this.want = true;
    this.startNative();
  }

  pause(by: SessionState["pausedBy"] = null): void {
    if (this.closed || (this.state.phase !== "listening" && this.state.phase !== "starting")) return;
    this.want = false;
    this.holdClock();
    this.set({ phase: "paused", pausedBy: by, levels: new Array<number>(LEVEL_BARS).fill(0) });
    this.stopNative();
  }

  /** The app left the screen: the microphone is off now, not once the recogniser gets round to it. */
  interrupt(): void {
    if (this.closed) return;
    if (this.state.phase === "finishing") {
      this.settleNow();
      this.complete();
    } else if (this.state.phase === "listening" || this.state.phase === "starting") this.stopFor("interruption");
    else if (this.state.phase === "paused" && this.native === "stopping") this.settleNow();
  }

  /** Paused, and it can't go on until this is allowed in Settings (null: it is again). */
  blocked(by: "denied" | null): void {
    if (this.closed || this.state.phase !== "paused") return;
    if (by) this.set({ pausedBy: by });
    else if (this.state.pausedBy === "denied") this.set({ pausedBy: "interruption" });
  }

  resume(): void {
    if (this.closed || this.state.phase !== "paused") return;
    this.quickEnds = 0;
    this.want = true;
    this.set({ phase: "starting", pausedBy: null });
    // Still finishing the last stretch: its `end` starts the next.
    if (this.native === "idle") this.startNative();
  }

  /** Stop: the words go to onDone once the last of them has settled. */
  finish(by: "stop" | "limit" = "stop"): void {
    if (this.closed || ["finishing", "done", "problem"].includes(this.state.phase)) return;
    this.doneBy = by;
    this.want = false;
    this.holdClock();
    this.set({ phase: "finishing" });
    // Cut off already: nothing more is coming from it.
    if (this.native === "idle" || this.native === "aborting") this.complete();
    else this.stopNative();
  }

  /** Cancel (or the sheet went away): stop listening, drop the words. */
  cancel(): void {
    this.close();
  }

  // ── The recogniser ────────────────────────────────────────────────────────

  private startNative(): void {
    this.clear("restart");
    if (this.closed || !this.want) return;
    this.native = "starting";
    this.started = true;
    this.startedAt = this.now();
    this.heardSinceStart = false;
    this.set({ language: this.o.languages[this.languageAt] });
    this.clear("start");
    this.timers.start = setTimeout(() => {
      if (this.native !== "starting") return;
      // No word from it, but its microphone may be on: cut it off before anything else.
      if (++this.quickEnds >= MAX_QUICK_ENDS) this.stopFor("microphone");
      else this.cutOff();
    }, START_TIMEOUT_MS);
    try {
      this.o.recogniser.start(this.state.language);
    } catch {
      this.native = "idle";
      this.fail({ kind: "unsupported" });
    }
  }

  private stopNative(): void {
    this.clear("restart");
    this.clear("start");
    if (this.native === "aborting") return;
    if (this.native === "idle") {
      // Between two tries: nothing should be running, and now nothing is.
      this.quietly(() => this.o.recogniser.abort());
      return;
    }
    const asked = this.native === "stopping";
    this.native = "stopping";
    this.clear("settle");
    this.timers.settle = setTimeout(() => {
      // It never said it ended. Cut it off; what it heard is kept.
      this.quietly(() => this.o.recogniser.abort());
      this.ended();
    }, SETTLE_MS);
    // (Last: it may say it has ended before this returns.)
    if (!asked) this.quietly(() => this.o.recogniser.stop());
  }

  /** Abort this attempt. Its late callbacks are ignored; its end (or silence) lets the next one start. */
  private cutOff(): void {
    this.clear("restart");
    this.clear("start");
    this.clear("settle");
    this.native = "aborting";
    this.words = settleWords(this.words);
    this.timers.settle = setTimeout(() => this.ended(true), SETTLE_MS);
    this.quietly(() => this.o.recogniser.abort());
  }

  /** Cut it off without waiting for anything; what it heard is kept. */
  private settleNow(): void {
    if (this.native !== "idle") this.cutOff();
    this.holdClock();
  }

  private on(e: RecogniserEvent): void {
    if (this.closed) return;
    if (this.native === "aborting") {
      if (e.type === "end") this.ended(true);
      return;
    }
    switch (e.type) {
      case "start":
        if (this.native !== "starting") return;
        this.clear("start");
        this.native = "running";
        if (this.want) {
          this.runningSince = this.now();
          this.ticker ??= setInterval(() => this.tick(), TICK_MS);
          this.set({ phase: "listening" });
        }
        return;
      case "result":
        // (Also after Pause or Stop: the last stretch settling.)
        // Before it has said it started, it's the previous run's, kept already.
        if (this.native === "idle" || this.native === "starting") return;
        this.heardSinceStart = true;
        this.quickEnds = 0;
        this.words =
          e.from !== undefined && e.to !== undefined
            ? hearTimed(this.words, e.transcript, e.isFinal, e.from, e.to)
            : hearWords(this.words, e.transcript, e.isFinal);
        this.set({
          text: wordsText(this.words),
          // A recogniser that never reports the volume still shows it's hearing something.
          ...(this.want && this.now() - this.lastVolumeAt > 1000 ? { levels: pushLevel(this.state.levels, 0.5) } : {}),
        });
        return;
      case "volume":
        if (!this.want || this.native !== "running") return;
        this.lastVolumeAt = this.now();
        this.set({ levels: pushLevel(this.state.levels, levelOf(e.value)) });
        return;
      case "error":
        this.onError(e.code, e.message);
        return;
      case "end":
        if (this.native === "idle" || this.native === "starting") return; // a previous run's
        this.ended();
        return;
    }
  }

  private onError(code: string, message: string): void {
    if (this.native === "idle") return;
    const meaning = errorMeaning(code, message);
    if (meaning === "ignore") return;
    // Finishing or pausing: whatever it says now, the words are kept and its end follows.
    if (!this.want) return;
    // Every error ends the run; the native side's own `end` may come late or (before it started) not be told apart.
    switch (meaning) {
      case "again":
        this.ended();
        return;
      case "language":
        if (this.languageAt + 1 < this.o.languages.length) {
          this.languageAt++;
          this.ended(true);
        } else this.fail(this.o.platform === "android" ? { kind: "download", language: this.state.language } : { kind: "unsupported" });
        return;
      case "interrupted":
        this.stopFor("interruption");
        return;
      case "microphone":
        this.stopFor("microphone");
        return;
      case "denied":
      case "dictationOff":
        this.fail({ kind: meaning });
        return;
    }
  }

  /** The run is over: start the next, or finish. */
  private ended(expected = false): void {
    if (this.closed) return;
    const useless = this.native === "starting" || (!this.heardSinceStart && this.now() - this.startedAt < QUICK_END_MS);
    this.native = "idle";
    this.clear("settle");
    this.clear("start");
    this.words = settleWords(this.words);
    this.holdClock();
    if (this.state.phase === "finishing") return this.complete();
    if (!this.want) return;
    if (!expected && useless && ++this.quickEnds >= MAX_QUICK_ENDS) {
      this.stopFor("microphone");
      return;
    }
    this.clear("restart");
    this.timers.restart = setTimeout(() => this.startNative(), RESTART_MS * (1 + this.quickEnds));
  }

  /** It can't go on. With words: paused, so Stop still saves them. Without: say what's wrong. */
  private stopFor(by: "interruption" | "microphone"): void {
    this.want = false;
    this.holdClock();
    if (this.native !== "idle") this.cutOff();
    this.words = settleWords(this.words);
    this.clear("restart");
    if (by === "interruption" || this.state.text) {
      this.set({ phase: "paused", pausedBy: by, levels: new Array<number>(LEVEL_BARS).fill(0) });
    } else this.fail({ kind: "microphone" });
  }

  private fail(problem: Problem): void {
    this.want = false;
    this.holdClock();
    if (this.state.text) {
      // Never throw words away over an error: they can still be saved.
      if (this.native !== "idle") this.cutOff();
      this.words = settleWords(this.words);
      // Why, where Settings can put it right (the sheet offers that).
      const by = problem.kind === "denied" || problem.kind === "dictationOff" ? problem.kind : "microphone";
      this.set({ phase: "paused", pausedBy: by, levels: new Array<number>(LEVEL_BARS).fill(0) });
      return;
    }
    this.set({ phase: "problem", problem });
    this.close();
  }

  private complete(): void {
    const text = wordsText(this.words);
    if (!text) {
      this.set({ phase: "problem", problem: { kind: "nothingHeard" } });
      this.close();
      return;
    }
    this.set({ phase: "done", text });
    this.close();
    this.o.onDone(text, this.doneBy);
  }

  // ── The clock: only while it's listening ─────────────────────────────────

  private elapsed(): number {
    return this.spentMs + (this.runningSince === null ? 0 : this.now() - this.runningSince);
  }
  private holdClock(): void {
    this.spentMs = this.elapsed();
    this.runningSince = null;
  }
  private tick(): void {
    const ms = Math.min(LIMIT_MS, this.elapsed());
    if (ms !== this.state.elapsedMs) this.set({ elapsedMs: ms });
    if (ms >= LIMIT_MS) this.finish("limit");
  }

  private set(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    this.o.onChange(this.state);
  }
  private clear(t: keyof SpeakSession["timers"]): void {
    if (this.timers[t]) clearTimeout(this.timers[t]);
    this.timers[t] = undefined;
  }
  /** Over, whichever way: no timers, no callbacks, and the microphone off (aborting what has already ended does nothing). */
  private close(): void {
    if (this.closed) return;
    this.closed = true;
    this.want = false;
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.clear("restart");
    this.clear("settle");
    this.clear("start");
    this.unlisten();
    if (this.started) this.quietly(() => this.o.recogniser.abort());
  }
  private quietly(fn: () => void): void {
    try {
      fn();
    } catch {
      // the recogniser is gone; nothing to stop
    }
  }
}
