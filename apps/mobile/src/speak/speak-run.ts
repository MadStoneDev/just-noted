// Everything between the speak sheet and one session (speak-session.ts):
// permissions, languages, downloads, the app leaving the screen, and the
// server switching the feature off. Pure (the phone is passed in), so it's
// tested without one (speak-run.test.ts).
//
//  - Listening only ever starts with the app in front. Leaving the app while
//    it's getting ready drops that attempt: the person taps to go on.
//  - The one exception is the system's permission dialog, which Android
//    reports as leaving the app. Answering it and being back straight away
//    goes on by itself.
//  - Every start, download and Resume is checked again after each wait: closed,
//    switched off, left or started over meanwhile means it's dropped.

import type { Problem } from "./speak-rules";
import { SpeakSession, type Recogniser, type SessionState } from "./speak-session";

export type Ready = { ok: true; languages: string[]; phoneLanguage: string | null } | { ok: false; problem: Problem };
/** "unavailable": the phone's recogniser is gone. */
export type Download = "done" | "started" | "failed" | "unavailable";

export interface RunView {
  session: SessionState | null;
  problem: Problem | null;
  phoneLanguage: string | null;
  /** Nothing is listening until the person taps: the first time ("start"), or after leaving the app. */
  waiting: "start" | "interrupted" | null;
  /** The server switched the feature off: what was said can be saved, nothing more can be. */
  off: boolean;
}

export interface RunPhone {
  recogniser: Recogniser;
  platform: "ios" | "android";
  /** Can this phone do it, and may we? Asks the first time. */
  permit(): Promise<Problem | null>;
  /** May we, without asking. */
  permitted(): Promise<boolean>;
  languages(onlyInstalled: boolean): Promise<Ready>;
  download(language: string): Promise<Download>;
  /** The app is on the screen and active. */
  inFront(): boolean;
}

export interface RunOptions {
  phone: RunPhone;
  onView: (v: RunView) => void;
  onDone: (text: string) => void;
  /** Switched off with nothing to save: close the sheet. */
  onOff: () => void;
  now?: () => number;
}

/** How soon after answering the permission dialog the app must be in front to go on by itself. */
export const FRONT_MS = 1500;

export class SpeakRun {
  private view: RunView = { session: null, problem: null, phoneLanguage: null, waiting: null, off: false };
  private session: SpeakSession | null = null;
  private attempt = 0;
  private doing: "nothing" | "asking" | "preparing" | "downloading" = "nothing";
  private leftDuringDownload = false;
  private onlyInstalled = false;
  private closed = false;
  private arrived: (() => void) | null = null;
  private readonly now: () => number;

  constructor(private readonly o: RunOptions) {
    this.now = o.now ?? (() => performance.now());
  }

  get snapshot(): RunView {
    return this.view;
  }

  /** The sheet is up. `askFirst`: say who gets the words, and listen once Start is tapped. */
  open(askFirst: boolean): void {
    if (askFirst) this.set({ waiting: "start" });
    else void this.begin();
  }

  async begin(onlyInstalled = false): Promise<void> {
    if (this.closed || this.view.off) return;
    const mine = this.drop();
    this.onlyInstalled = onlyInstalled;
    this.set({ session: null, problem: null, waiting: null });

    this.doing = "asking";
    const refused = await this.o.phone.permit().catch((): Problem => ({ kind: "microphone" }));
    if (!this.current(mine)) return;
    this.doing = "preparing";
    if (refused) return this.fail(refused);
    if (!(await this.backInFront(mine))) return;

    const ready = await this.o.phone.languages(onlyInstalled).catch((): Ready => ({ ok: false, problem: { kind: "microphone" } }));
    if (!this.current(mine)) return;
    if (!ready.ok) return this.fail(ready.problem);
    if (!this.o.phone.inFront()) return this.hold();

    this.doing = "nothing";
    this.set({ phoneLanguage: ready.phoneLanguage });
    const session: SpeakSession = new SpeakSession({
      recogniser: this.o.phone.recogniser,
      languages: ready.languages,
      platform: this.o.phone.platform,
      now: this.now,
      onChange: (st) => {
        if (this.closed || this.session !== session) return;
        if (st.problem && this.view.off) return this.o.onOff();
        this.set({ session: st, ...(st.problem ? { problem: st.problem } : {}) });
      },
      onDone: (text) => this.o.onDone(text),
    });
    this.session = session;
    session.start();
  }

  /** Start, or Resume. The permission is checked again each time: it can be taken away in between. */
  async resume(): Promise<void> {
    if (this.closed || this.view.off) return;
    if (this.view.waiting) return this.begin(this.onlyInstalled);
    const s = this.session;
    if (s?.snapshot.phase !== "paused") return;
    const mine = ++this.attempt;
    // Not known: the recogniser itself refuses without it.
    const allowed = await this.o.phone.permitted().catch(() => true);
    if (!this.current(mine) || this.session !== s) return;
    if (!allowed) return s.blocked("denied");
    if (this.o.phone.inFront()) s.resume();
  }

  pause(): void {
    if (this.session) {
      this.attempt++; // a Resume still being checked
      this.session.pause();
    }
  }

  finish(): void {
    if (this.session) {
      this.attempt++;
      this.session.finish();
    }
  }

  /** The note became shared while the sheet was open: stop until the person has seen who gets the words. */
  askAgain(): void {
    if (this.closed || this.view.off) return;
    if (this.session && !this.view.problem) this.pause();
    else if (this.doing === "downloading") this.leftDuringDownload = true; // no starting by itself after it
    else if (this.doing === "asking" || this.doing === "preparing") this.hold("start");
  }

  /** The app left the screen. */
  background(): void {
    if (this.closed) return;
    if (this.doing === "preparing") return this.hold();
    if (this.doing === "downloading") this.leftDuringDownload = true;
    if (this.session) {
      this.attempt++;
      this.session.interrupt();
    }
  }

  /** The app is in front again: never listens by itself, unless Settings was the way to make it work. */
  async foreground(): Promise<void> {
    if (this.closed) return;
    this.arrived?.();
    if (this.view.off) return;
    const problem = this.view.problem;
    const s = this.session;
    if (problem?.kind === "dictationOff") return this.begin(this.onlyInstalled);
    const blocked = s?.snapshot.phase === "paused" && s.snapshot.pausedBy === "denied";
    if (problem?.kind !== "denied" && !blocked) return;
    const mine = this.attempt;
    const allowed = await this.o.phone.permitted().catch(() => false);
    if (!allowed || !this.current(mine) || !this.o.phone.inFront()) return;
    if (blocked) s.blocked(null);
    else return this.begin(this.onlyInstalled);
  }

  async download(language: string): Promise<void> {
    if (this.closed || this.view.off) return;
    const mine = this.drop();
    this.set({ session: null, waiting: null, problem: { kind: "downloading", language } });
    this.doing = "downloading";
    this.leftDuringDownload = false;
    const r = await this.o.phone.download(language).catch((): Download => "failed");
    if (!this.current(mine)) return;
    this.doing = "nothing";
    if (r === "started") return;
    if (r === "unavailable") return this.fail({ kind: "unsupported" });
    // Couldn't download: make do with what's here.
    this.onlyInstalled = r === "failed";
    if (this.leftDuringDownload || !this.o.phone.inFront()) return this.hold();
    return this.begin(this.onlyInstalled);
  }

  /** The server's switch. Off: the microphone goes off; words already said stay, to be saved or discarded. */
  setOff(off: boolean): void {
    if (this.closed || off === this.view.off) return;
    if (!off) return this.set({ off: false });
    this.attempt++;
    this.doing = "nothing";
    const s = this.session;
    if (s && !this.view.problem && (s.snapshot.text || s.snapshot.phase === "finishing")) {
      this.set({ off: true });
      s.interrupt();
      return;
    }
    this.drop();
    this.set({ off: true, session: null, problem: null, waiting: null });
    this.o.onOff();
  }

  close(): void {
    if (this.closed) return;
    this.drop();
    this.closed = true;
  }

  /** Nothing that was going on counts any more. */
  private drop(): number {
    const s = this.session;
    this.session = null;
    s?.cancel();
    this.doing = "nothing";
    this.arrived?.();
    return ++this.attempt;
  }

  private current(attempt: number): boolean {
    return !this.closed && !this.view.off && this.attempt === attempt;
  }

  private hold(waiting: "start" | "interrupted" = "interrupted"): void {
    this.drop();
    this.set({ session: null, problem: null, waiting });
  }

  private fail(problem: Problem): void {
    this.doing = "nothing";
    this.set({ problem });
  }

  /** In front, or in front again within FRONT_MS (the permission dialog closing). False: not going on. */
  private async backInFront(mine: number): Promise<boolean> {
    if (this.o.phone.inFront()) return true;
    const since = this.now();
    // Timers stand still while Android has the app in the background, so the time is checked too.
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, FRONT_MS);
      this.arrived = () => (clearTimeout(t), resolve());
    });
    this.arrived = null;
    if (!this.current(mine)) return false;
    if (this.o.phone.inFront() && this.now() - since <= FRONT_MS) return true;
    this.hold();
    return false;
  }

  private set(patch: Partial<RunView>): void {
    if (this.closed) return;
    this.view = { ...this.view, ...patch };
    this.o.onView(this.view);
  }
}
