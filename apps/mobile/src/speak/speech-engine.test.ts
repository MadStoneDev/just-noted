import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INSTALL_WAIT_MS, SpeechEngines, type Transcriber } from "./speech-engine";
import { SpeakSession, type Recogniser, type RecogniserEvent } from "./speak-session";

class Fake implements Recogniser {
  calls: string[] = [];
  on: ((e: RecogniserEvent) => void) | null = null;
  start(language: string) {
    this.calls.push(`start ${language}`);
    this.on?.({ type: "start" });
  }
  stop() {
    this.calls.push("stop");
    this.on?.({ type: "end" });
  }
  abort() {
    this.calls.push("abort");
  }
  listen(on: (e: RecogniserEvent) => void) {
    this.on = on;
    return () => void (this.on = null);
  }
}
class FakeTranscriber extends Fake implements Transcriber {
  installs: string[] = [];
  constructor(
    readonly states: Record<string, "ready" | "download" | "unavailable">,
    readonly install_: () => Promise<boolean> = async () => true,
    readonly gives: (l: string) => string = (l) => l,
  ) {
    super();
  }
  async check(language: string) {
    return { state: this.states[language] ?? ("unavailable" as const), language: this.gives(language) };
  }
  install(language: string) {
    this.installs.push(language);
    return this.install_();
  }
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("which engine listens", () => {
  it("before iOS 26 (no transcriber): the standard one", async () => {
    const std = new Fake();
    const e = new SpeechEngines(std, null);
    await e.prepare(["en-AU"]);
    e.start("en-AU");
    expect(e.engineFor("en-AU")).toBe("standard");
    expect(std.calls).toEqual(["start en-AU"]);
  });

  it("iOS 26 with its model here: the transcriber, and nothing from the other", async () => {
    const [std, t] = [new Fake(), new FakeTranscriber({ "en-AU": "ready" })];
    const e = new SpeechEngines(std, t);
    const heard: RecogniserEvent[] = [];
    e.listen((x) => heard.push(x));
    await e.prepare(["en-AU", "en-US"]);
    e.start("en-AU");
    std.on?.({ type: "result", transcript: "no", isFinal: true });
    e.stop();
    expect(t.calls).toEqual(["start en-AU", "stop"]);
    expect(std.calls).toEqual([]);
    expect(t.installs).toEqual([]);
    expect(heard.map((x) => x.type)).toEqual(["start", "end"]);
  });

  it("iOS 26 on a phone without it, or without the language: the standard one", async () => {
    const e = new SpeechEngines(new Fake(), new FakeTranscriber({}));
    await e.prepare(["en-AU"]);
    expect(e.engineFor("en-AU")).toBe("standard");
  });

  it("a model that's quick to get is used straight away; only the first language's is fetched", async () => {
    const t = new FakeTranscriber({ "en-AU": "download", "en-US": "download" });
    const e = new SpeechEngines(new Fake(), t);
    await e.prepare(["en-AU", "en-US"]);
    expect(t.installs).toEqual(["en-AU"]);
    expect(e.engineFor("en-AU")).toBe("transcriber");
    expect(e.engineFor("en-US")).toBe("standard");
  });

  it("a slow download isn't waited for, nor a failed one (offline): the standard one listens", async () => {
    for (const install of [() => new Promise<boolean>(() => {}), () => Promise.reject(new Error("offline"))]) {
      const e = new SpeechEngines(new Fake(), new FakeTranscriber({ "en-AU": "download" }, install));
      const done = e.prepare(["en-AU"]);
      await vi.advanceTimersByTimeAsync(INSTALL_WAIT_MS);
      await done;
      expect(e.engineFor("en-AU")).toBe("standard");
    }
  });

  it("offered American English for Australian: the standard one, in Australian", async () => {
    const t = new FakeTranscriber({ "en-AU": "ready" }, undefined, () => "en-US");
    const e = new SpeechEngines(new Fake(), t);
    await e.prepare(["en-AU"]);
    expect(e.engineFor("en-AU")).toBe("standard");
  });

  it("the transcriber failing part-way: the other goes on, words kept, its late events ignored", async () => {
    const [std, t] = [new Fake(), new FakeTranscriber({ "en-AU": "ready" })];
    const e = new SpeechEngines(std, t);
    await e.prepare(["en-AU"]);
    const done: string[] = [];
    const s = new SpeakSession({ recogniser: e, languages: ["en-AU"], platform: "ios", onChange: () => {}, onDone: (text) => done.push(text) });
    s.start();
    t.on?.({ type: "result", transcript: "Buy milk", isFinal: false, from: 0, to: 1 });
    t.on?.({ type: "error", code: "engine-failed", message: "" });
    t.on?.({ type: "end" });
    vi.advanceTimersByTime(300);
    expect(std.calls).toEqual(["start en-AU"]);
    t.on?.({ type: "result", transcript: "Buy milk", isFinal: true, from: 0, to: 1 });
    std.on?.({ type: "result", transcript: "and eggs", isFinal: true });
    s.finish();
    expect(done).toEqual(["Buy milk and eggs"]);
  });
});
