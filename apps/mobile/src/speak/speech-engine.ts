// Which of iOS's two speech engines listens. Both run on the phone only.
//
//   iOS 26+, where the phone has it   SpeechTranscriber (modules/jn-speech)
//   anything else                     SFSpeechRecognizer, on-device only
//                                     (expo-speech-recognition)
//
// The newer one needs a model for the language. iOS has it already, or fetches
// it from Apple: that's asked for, waited on for a moment, and left to finish
// by itself; meanwhile the other engine listens. If the newer one ever fails,
// the other takes over in the same go, words kept (speak-session.ts starts
// again after an error). Pure: tested without a phone (speech-engine.test.ts).

import { sameSpoken } from "./speak-rules";
import type { Recogniser, RecogniserEvent } from "./speak-session";

export interface Transcriber extends Recogniser {
  check(language: string): Promise<{ state: "ready" | "download" | "unavailable"; language?: string }>;
  /** True: the model is here now. */
  install(language: string): Promise<boolean>;
}

/** How long opening the sheet waits for a model: long enough for one that's on the phone already. */
export const INSTALL_WAIT_MS = 3000;
const CHECK_WAIT_MS = 2000;

const within = <T>(work: Promise<T>, ms: number, otherwise: T): Promise<T> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(otherwise), ms);
    const done = (v: T) => (clearTimeout(t), resolve(v));
    work.then(done, () => done(otherwise));
  });

export class SpeechEngines implements Recogniser {
  private ready = new Set<string>();
  private using: Recogniser;

  constructor(
    private readonly standard: Recogniser,
    private readonly transcriber: Transcriber | null,
  ) {
    this.using = standard;
  }

  /** Before listening: which languages the transcriber can do. Only the first one's model is fetched. */
  async prepare(languages: string[]): Promise<void> {
    const t = this.transcriber;
    if (!t) return;
    const ready = new Set<string>();
    await Promise.all(
      languages.map(async (language, i) => {
        const has = await within(t.check(language), CHECK_WAIT_MS, { state: "unavailable" as const });
        // Offered another country's English (or French …): the other engine has the right one.
        if (has.state === "unavailable" || !has.language || !sameSpoken(has.language, language)) return;
        if (has.state === "ready" || (i === 0 && (await within(t.install(language), INSTALL_WAIT_MS, false)))) ready.add(language);
      }),
    );
    this.ready = ready;
  }

  engineFor(language: string): "transcriber" | "standard" {
    return this.ready.has(language) ? "transcriber" : "standard";
  }

  start(language: string): void {
    this.using = this.transcriber && this.ready.has(language) ? this.transcriber : this.standard;
    this.using.start(language);
  }
  stop(): void {
    this.using.stop();
  }
  abort(): void {
    this.using.abort();
  }
  /** Only the one that's listening is heard. */
  listen(on: (e: RecogniserEvent) => void): () => void {
    const offs = [this.standard, this.transcriber].flatMap((engine) =>
      engine
        ? [
            engine.listen((e) => {
              if (engine !== this.using) return;
              if (engine === this.transcriber && e.type === "error" && e.code === "engine-failed") {
                this.ready.clear();
                // Listen again, with the other one.
                on({ ...e, code: "busy" });
              } else on(e);
            }),
          ]
        : [],
    );
    return () => offs.forEach((off) => off());
  }
}
