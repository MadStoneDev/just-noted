import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Problem } from "./speak-rules";
import { FRONT_MS, SpeakRun, type Download, type Ready, type RunPhone, type RunView } from "./speak-run";
import type { RecogniserEvent } from "./speak-session";

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const READY: Ready = { ok: true, languages: ["en-AU"], phoneLanguage: "en-AU" };

/** A phone: in front or not, with answers that can be made to wait. */
function setup(over: Partial<RunPhone> = {}) {
  const p = {
    front: true,
    allowed: true,
    /** The microphone, as the phone's light shows it. */
    mic: false,
    starts: 0,
    startedInBackground: false,
    listener: null as ((e: RecogniserEvent) => void) | null,
  };
  const phone: RunPhone = {
    platform: "android",
    permit: async (): Promise<Problem | null> => (p.allowed ? null : { kind: "denied" }),
    permitted: async () => p.allowed,
    languages: async () => READY,
    download: async (): Promise<Download> => "done",
    inFront: () => p.front,
    recogniser: {
      start: () => {
        p.mic = true;
        p.starts++;
        if (!p.front) p.startedInBackground = true;
        p.listener?.({ type: "start" });
      },
      stop: () => {
        p.mic = false;
        p.listener?.({ type: "end" });
      },
      abort: () => void (p.mic = false),
      listen: (on) => ((p.listener = on), () => void (p.listener = null)),
    },
    ...over,
  };
  const views: RunView[] = [];
  const done: string[] = [];
  const onOff = vi.fn();
  const run = new SpeakRun({ phone, onView: (v) => views.push(v), onDone: (t) => done.push(t), onOff });
  const leave = () => ((p.front = false), run.background());
  const back = () => ((p.front = true), run.foreground());
  const say = (transcript: string) => p.listener?.({ type: "result", transcript, isFinal: true });
  return { p, run, done, onOff, leave, back, say, view: () => run.snapshot };
}
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("starting", () => {
  it("listens as soon as it's ready", async () => {
    const { p, run, view } = setup();
    run.open(false);
    await pass();
    expect(p.mic).toBe(true);
    expect(view().session?.phase).toBe("listening");
  });

  it("a shared note: nothing is asked or heard until Start", async () => {
    const permit = vi.fn(async () => null);
    const { p, run, view } = setup({ permit });
    run.open(true);
    await pass(5000);
    expect(view().waiting).toBe("start");
    expect(permit).not.toHaveBeenCalled();
    expect(p.starts).toBe(0);
    void run.resume();
    await pass();
    expect(p.mic).toBe(true);
  });

  it("the note becoming shared while speaking pauses it; Resume goes on", async () => {
    const { p, run, view, say } = setup();
    run.open(false);
    await pass();
    say("first");
    run.askAgain();
    expect(p.mic).toBe(false);
    expect(view().session).toMatchObject({ phase: "paused", text: "first" });
    void run.resume();
    await pass();
    expect(p.mic).toBe(true);
  });
});

describe("never in the background", () => {
  it("left while the languages are being read: a late answer starts nothing, and coming back waits for a tap", async () => {
    const languages = later<Ready>();
    const { p, run, view, leave, back } = setup({ languages: () => languages.promise });
    run.open(false);
    await pass();
    leave();
    languages.resolve(READY);
    await pass(10_000);
    expect(p.starts).toBe(0);
    expect(view().waiting).toBe("interrupted");
    await back();
    await pass(10_000);
    expect(p.starts).toBe(0);
    void run.resume();
    await pass();
    expect(p.mic).toBe(true);
    expect(p.startedInBackground).toBe(false);
  });

  it("the permission dialog (Android: the app looks left) goes on by itself once it's answered", async () => {
    const answer = later<Problem | null>();
    const { p, run, leave, back } = setup({ permit: () => answer.promise });
    run.open(false);
    leave();
    await pass(20_000);
    answer.resolve(null);
    await pass(100);
    expect(p.starts).toBe(0);
    await back();
    await pass();
    expect(p.mic).toBe(true);
    expect(p.startedInBackground).toBe(false);
  });

  it("permission granted but the app not in front soon after: waits for a tap", async () => {
    const answer = later<Problem | null>();
    const { p, run, view, leave, back } = setup({ permit: () => answer.promise });
    run.open(false);
    leave();
    answer.resolve(null);
    await pass(FRONT_MS + 1);
    expect(view().waiting).toBe("interrupted");
    await back();
    await pass(5000);
    expect(p.starts).toBe(0);
  });

  it("left while listening: the microphone is off at once, and only Resume turns it on", async () => {
    const { p, run, view, leave, back, say } = setup();
    run.open(false);
    await pass();
    say("so far");
    leave();
    expect(p.mic).toBe(false);
    await back();
    await pass(10_000);
    expect(p.mic).toBe(false);
    expect(view().session).toMatchObject({ phase: "paused", pausedBy: "interruption", text: "so far" });
    void run.resume();
    await pass(5000);
    expect(p.mic).toBe(true);
  });

  it("left while Resume is checking the permission: it doesn't start", async () => {
    const check = later<boolean>();
    const { p, run, leave, say } = setup({ permitted: () => check.promise });
    run.open(false);
    await pass();
    say("so far");
    run.pause();
    void run.resume();
    leave();
    check.resolve(true);
    await pass(10_000);
    expect(p.starts).toBe(1);
    expect(p.mic).toBe(false);
  });

  it("a language pack that finishes downloading after the app was left waits for a tap", async () => {
    const got = later<Download>();
    const { p, run, view, leave, back } = setup({ download: () => got.promise });
    void run.download("fr-FR");
    leave();
    await back();
    got.resolve("done");
    await pass(5000);
    expect(p.starts).toBe(0);
    expect(view().waiting).toBe("interrupted");
  });

  it("closed while anything is on its way: nothing starts", async () => {
    for (const step of ["permit", "languages", "download"] as const) {
      const wait = later<never>();
      const { p, run } = setup({ [step]: () => wait.promise });
      if (step === "download") void run.download("fr-FR");
      else run.open(false);
      await pass();
      run.close();
      wait.resolve((step === "permit" ? null : step === "languages" ? READY : "done") as never);
      await pass(10_000);
      expect(p.starts, step).toBe(0);
    }
  });

  it("closed while listening: the microphone is off", async () => {
    const { p, run } = setup();
    run.open(false);
    await pass();
    run.close();
    expect(p.mic).toBe(false);
    await pass(60_000);
    expect(p.starts).toBe(1);
  });
});

describe("the recogniser disappearing", () => {
  it("gone when the download is asked for: says the phone can't", async () => {
    const { p, run, view } = setup({ download: async () => "unavailable" });
    await run.download("fr-FR");
    expect(view().problem).toEqual({ kind: "unsupported" });
    expect(p.starts).toBe(0);
  });
  it("a failed download makes do with the languages that are here", async () => {
    const languages = vi.fn(async () => READY);
    const { p, run } = setup({ download: async () => "failed", languages });
    await run.download("fr-FR");
    await pass();
    expect(languages).toHaveBeenCalledWith(true);
    expect(p.mic).toBe(true);
  });
});

describe("switched off by the server", () => {
  it("while getting ready: nothing starts, and the sheet closes", async () => {
    const languages = later<Ready>();
    const { p, run, onOff } = setup({ languages: () => languages.promise });
    run.open(false);
    await pass();
    run.setOff(true);
    languages.resolve(READY);
    await pass(5000);
    expect(onOff).toHaveBeenCalledTimes(1);
    expect(p.starts).toBe(0);
  });

  it("while speaking: the microphone stops, Resume does nothing, and the words can still be saved", async () => {
    const { p, run, done, onOff, view, leave, back, say } = setup();
    run.open(false);
    await pass();
    say("keep me");
    run.setOff(true);
    expect(p.mic).toBe(false);
    expect(onOff).not.toHaveBeenCalled();
    expect(view()).toMatchObject({ off: true, session: { phase: "paused", text: "keep me" } });
    void run.resume();
    leave();
    await back();
    await pass(10_000);
    expect(p.starts).toBe(1);
    run.finish();
    expect(done).toEqual(["keep me"]);
  });

  it("back from Settings with the permission, but switched off meanwhile: doesn't start", async () => {
    const { p, run, onOff, leave, back } = setup();
    p.allowed = false;
    run.open(false);
    await pass();
    leave();
    p.allowed = true;
    run.setOff(true);
    await back();
    await pass(5000);
    expect(onOff).toHaveBeenCalled();
    expect(p.starts).toBe(0);
  });
});

describe("permission", () => {
  it("refused at first: back from Settings with it allowed goes on; still refused doesn't ask again", async () => {
    const { p, run, view, leave, back } = setup();
    p.allowed = false;
    run.open(false);
    await pass();
    expect(view().problem).toEqual({ kind: "denied" });
    leave();
    await back();
    expect(view().problem).toEqual({ kind: "denied" });
    leave();
    p.allowed = true;
    await back();
    await pass();
    expect(p.mic).toBe(true);
  });

  it("taken away with words said: Resume checks first, Settings is offered, and the same words and time go on", async () => {
    const { p, run, view, leave, back, say } = setup();
    run.open(false);
    await pass();
    say("half");
    await pass(10_000);
    run.pause();
    p.allowed = false;
    await run.resume();
    expect(p.starts).toBe(1);
    expect(view().session).toMatchObject({ phase: "paused", pausedBy: "denied", text: "half" });
    leave();
    p.allowed = true;
    await back();
    expect(view().session).toMatchObject({ phase: "paused", pausedBy: "interruption" });
    expect(p.starts).toBe(1);
    await run.resume();
    await pass(5000);
    expect(view().session).toMatchObject({ phase: "listening", text: "half", elapsedMs: 15_000 });
  });
});
