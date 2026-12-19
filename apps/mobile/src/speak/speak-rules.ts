// "Speak a note": the rules, pure and tested (speak-rules.test.ts). The
// session (speak-session.ts) and the sheet (speak-sheet.tsx) use them.

/** 5 minutes per go, with a gentle warning for the last 30 seconds. */
export const LIMIT_MS = 5 * 60_000;
export const WARN_MS = LIMIT_MS - 30_000;
export const DEFAULT_LANGUAGE = "en-AU";
/** createOnDeviceSpeechRecognizer as the recognition library uses it: Android 13. */
export const ANDROID_MIN_API = 33;

// ── Where the words go ──────────────────────────────────────────────────────

/** On the sheet, always, and read out by screen readers. True of the audio; the words are ordinary note text. */
export const AUDIO_PROMISE = "Audio stays on this phone";

/** Who gets the words once they're saved. */
export type Audience = "phone" | "account" | "shared";

/** Said on the sheet before and while listening. */
export function wordsGoTo(audience: Audience): string {
  switch (audience) {
    case "shared":
      return "The words will be shared with the people in this note when you tap Stop, or after 5 minutes.";
    case "account":
      return "The words are saved to your account when you tap Stop, or after 5 minutes.";
    case "phone":
      return "The words are saved only on this phone when you tap Stop, or after 5 minutes.";
  }
}

/** Where spoken words belong: the storage of the note they were for, and the account open then. */
export interface SpokenFrom {
  place: "account" | "phone";
  accountId: string | null;
}

/**
 * Where to keep words that couldn't go into their note: the same storage.
 * A phone-only note's words never go to an account, and an account's words
 * never go to another one (signed out or switched meanwhile: the phone).
 */
export function keepWhere(from: SpokenFrom, accountNow: string | null): "account" | "phone" {
  return from.place === "account" && from.accountId !== null && from.accountId === accountNow ? "account" : "phone";
}

/** 0:00 … 5:00 */
export function timerLabel(ms: number): string {
  const s = Math.floor(Math.max(0, Math.min(ms, LIMIT_MS)) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "28 seconds left", from 4:30; null before. */
export function limitWarning(ms: number): string | null {
  if (ms < WARN_MS) return null;
  const left = Math.max(0, Math.ceil((LIMIT_MS - ms) / 1000));
  return left === 1 ? "1 second left" : `${left} seconds left`;
}

// ── The words ───────────────────────────────────────────────────────────────
// Recognisers send a growing guess for what's being said (interim), then a
// final version of it, and start again for the next stretch. Two things go
// wrong with that, and both are dealt with here:
//  - Some (iOS before 18, on-device) start again after a pause without ever
//    sending the final one: the guess just shrinks to the new stretch. Those
//    earlier words are held, and kept as soon as it's clear a new stretch began.
//  - Some send a finished stretch over again: a second final when listening
//    stops or starts again (often with other punctuation), the same words once
//    more as a guess, or a "whole" version that still has the last stretch in
//    front. That takes the first one's place: it isn't more words. Someone who
//    really repeats themselves is told apart by the guess growing word by word;
//    a repeat by the recogniser arrives all at once.
// iOS 26's transcriber says which part of the audio each result is for, so
// nothing there has to be worked out: hearTimed.

/** A guess for one piece of the audio (seconds since listening started). */
interface Part {
  from: number;
  to: number;
  text: string;
}

export interface Words {
  /** Finished stretches. */
  done: string;
  /** A stretch whose guess suddenly shrank: kept, unless the guess grows back into it. */
  held: string;
  /** The current guess. */
  now: string;
  /** The last finished stretch, the end of `done` (while `reopened`: taken off it). "": none yet. */
  last: string;
  /** `done` without `last`. */
  before: string;
  /** How much of `done` is from before the recogniser last started. */
  base: number;
  /** The guess is `last` coming again: it takes its place. */
  reopened: boolean;
  /** hearTimed only: the guesses that make up `now`, and how far the audio is finished. */
  parts: Part[];
  through: number;
}
export const NO_WORDS: Words = { done: "", held: "", now: "", last: "", before: "", base: 0, reopened: false, parts: [], through: 0 };

const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef\u0e00-\u0e7f]/;
function join(a: string, b: string): string {
  if (!a || !b) return a || b;
  // Japanese, Chinese and Thai have no spaces between words.
  return CJK.test(a[a.length - 1]) && CJK.test(b[0]) ? a + b : `${a} ${b}`;
}
const clean = (t: string) => t.replace(/\s+/g, " ").trim();
/** How many words, roughly: two characters each in scripts without spaces. */
const count = (t: string) => (!t ? 0 : CJK.test(t) ? Math.ceil(t.length / 2) : t.split(" ").length);
const key = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]/gu, "");
const continues = (longer: string, start: string) => key(longer).startsWith(key(start));
/** The words to compare, without punctuation or capitals (characters, in scripts without spaces). */
const units = (t: string) => (CJK.test(t) ? [...key(t).replace(/ /g, "")] : key(t).split(" ").filter(Boolean));

/** How many words differ (added, missing or changed). */
function differing(a: string[], b: string[]): number {
  let row = b.map((_, i) => i + 1);
  a.forEach((x, i) => {
    let diagonal = i;
    let left = i + 1;
    row = row.map((up, j) => {
      const here = Math.min(up + 1, left + 1, diagonal + (x === b[j] ? 0 : 1));
      diagonal = up;
      left = here;
      return here;
    });
  });
  return b.length ? row[b.length - 1] : a.length;
}

/**
 * Is `text` the stretch `last` over again: the same words, or those and then
 * more? `nearly`: a word in four may have been heard differently this time
 * (not for a new guess: "one hundred and two", "one hundred and three").
 */
function repeats(text: string, last: string, isFinal: boolean, nearly: boolean): boolean {
  const l = units(last);
  const t = units(text);
  if (!l.length || !t.length) return false;
  const same = t.length === l.length && t.every((x, i) => x === l[i]);
  // Short ones ("Yes.") may well be said twice: only a final with no guess before it is a repeat.
  if (count(last) < 3) return same && isFinal;
  if (same || l.every((x, i) => x === t[i])) return true;
  const slack = nearly ? Math.floor(l.length / 4) : 0;
  return slack > 0 && differing(l, t.slice(0, l.length)) <= slack;
}

/** `text` is finished, after `before`. */
function finished(w: Words, before: string, text: string): Words {
  return { ...NO_WORDS, done: join(before, text), before, last: text, base: Math.min(w.base, before.length), through: w.through };
}

export function hearWords(w: Words, transcript: string, isFinal: boolean): Words {
  const text = clean(transcript);
  if (w.reopened) {
    if (!text && !isFinal) return w;
    if (text && repeats(text, w.last, isFinal, true)) return isFinal ? finished(w, w.done, text) : { ...w, now: text };
    // Something new after all: the repeat stands for the stretch it repeated.
    const kept = finished(w, w.done, w.now);
    return text ? hearWords(kept, text, isFinal) : kept;
  }
  if (text && w.last && !w.held) {
    const run = w.done.slice(w.base).trim();
    // All since it started listening, or just the last stretch.
    const again = [{ before: w.done.slice(0, w.base).trim(), last: run }, { before: w.before, last: w.last }].find((x) => x.last && repeats(text, x.last, isFinal, isFinal && !w.now));
    // With a guess already going it's only a repeat if that guess didn't start with those words itself.
    if (again && (!w.now || (count(again.last) >= 3 && !continues(w.now, firstWords(again.last, 1))))) {
      const base = Math.min(w.base, again.before.length);
      if (isFinal) return finished({ ...w, base }, again.before, text);
      return { ...w, done: again.before, before: again.before, last: again.last, base, now: text, reopened: true };
    }
  }
  if (isFinal) {
    const guess = join(w.held, w.now);
    if (!text) return guess ? finished(w, w.done, guess) : w;
    const held = w.held && !continues(text, w.held) ? w.held : "";
    // The guess had started again just now, and this is the new stretch's final.
    const shrank = !held && startedAgain(w.now, text) ? w.now : "";
    return finished(w, join(join(w.done, held), shrank), text);
  }
  if (!text) return w;
  if (w.held) {
    // Grew back into the held words: it was only a wobble.
    if (count(text) >= count(w.held) / 2 && continues(text, firstWords(w.held, 3))) return { ...w, held: "", now: text };
    // Shrank again: one more stretch is over.
    if (startedAgain(w.now, text)) return { ...finished(w, w.done, w.held), held: w.now, now: text };
    return { ...w, now: text };
  }
  if (startedAgain(w.now, text)) return { ...w, held: w.now, now: text };
  return { ...w, now: text };
}

/** Two results this close (seconds) are next to each other, not over the same audio. */
const TOUCHING = 0.1;

/**
 * The same, from a recogniser that says which audio each result is for: a
 * result replaces the guesses for its own audio and nothing else, and audio
 * that's finished is never added again. Words said twice are there twice.
 */
export function hearTimed(w: Words, transcript: string, isFinal: boolean, from: number, to: number): Words {
  if (to <= w.through + 0.01) return w;
  const text = clean(transcript);
  const earlier = w.parts.filter((p) => p.to <= from + TOUCHING && p.from < from);
  const later = w.parts.filter((p) => p.from >= to - TOUCHING && p.from > from);
  const all = (parts: Part[]) => parts.reduce((t, p) => join(t, p.text), "");
  if (!isFinal) {
    const parts = [...earlier, ...(text ? [{ from, to, text }] : []), ...later];
    return { ...w, parts, now: all(parts) };
  }
  // A guess isn't always followed by a final one: earlier ones are kept as they are.
  const done = join(join(w.done, all(earlier)), text);
  return { ...w, done, parts: later, now: all(later), through: to };
}

function firstWords(t: string, n: number): string {
  return CJK.test(t) ? t.slice(0, n * 2) : t.split(" ").slice(0, n).join(" ");
}

/** The guess went from several words to half as many or fewer: a new stretch. */
function startedAgain(before: string, now: string): boolean {
  const n = count(before);
  if (n < 2 || count(now) > n / 2) return false;
  // Only two or three words: "some one" → "someone" is a correction, "buy milk" → "and" isn't.
  return n >= 4 || key(before).slice(0, 2) !== key(now).slice(0, 2);
}

/** Everything heard so far. */
export function wordsText(w: Words): string {
  return join(join(w.done, w.held), w.now);
}

/** The recogniser stopped (pause, a restart): what it had so far is kept, and a late or second final of it isn't added again. */
export function settleWords(w: Words): Words {
  const guess = join(w.held, w.now);
  const kept = guess ? finished(w, w.done, guess) : w;
  return { ...kept, base: kept.done.length, parts: [], through: 0 };
}

/** The words as a new note's Markdown: plain text, never headings, lists or links by accident. */
export function wordsToMarkdown(text: string): string {
  return clean(text)
    .replace(/[\\`*_[\]<>~|]/g, "\\$&")
    .replace(/^([#+-])/, "\\$1")
    .replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
}

// ── The level meter ─────────────────────────────────────────────────────────

export const LEVEL_BARS = 32;

/** The recogniser's volume (-2…10, below 0 inaudible) as 0…1. */
export function levelOf(volume: number): number {
  return Number.isFinite(volume) ? Math.max(0, Math.min(1, volume / 10)) : 0;
}
export function pushLevel(levels: number[], level: number): number[] {
  return [...levels, level].slice(-LEVEL_BARS);
}

// ── The language ────────────────────────────────────────────────────────────

/** "en_AU" / "zh-Hans-CN" → its language and region ("en"/"AU", "zh"/"CN"). */
function parts(tag: string): { lang: string; region: string } {
  const [l = "", ...rest] = tag.split(/[-_]/);
  const lang = l.toLowerCase();
  return { lang: lang === "cmn" ? "zh" : lang, region: (rest.find((r) => /^([a-z]{2}|\d{3})$/i.test(r)) ?? "").toUpperCase() };
}
export function sameLanguage(a: string, b: string): boolean {
  return parts(a).lang === parts(b).lang;
}
/** The same language as spoken in the same place (en-AU isn't en-US). A tag without a place fits any. */
export function sameSpoken(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  return x.lang === y.lang && (!x.region || !y.region || x.region === y.region);
}
/** Which of `tags` best stands in for `want`: itself, else its language (for English: Australian, British, American first). */
export function closest(want: string, tags: readonly string[]): string | null {
  const w = parts(want);
  const same = tags.filter((t) => parts(t).lang === w.lang);
  const region = (r: string) => same.find((t) => parts(t).region === r);
  return region(w.region) ?? (w.lang === "en" ? (region("AU") ?? region("GB") ?? region("US")) : undefined) ?? same[0] ?? null;
}

export type LanguageChoice =
  /** Listen in the first that works. */
  | { kind: "use"; languages: string[] }
  /** Android: recognised on the phone once its language pack is downloaded. */
  | { kind: "download"; language: string };

/**
 * The language to listen in: the phone's, else English (Australia).
 * `installed` null: the phone doesn't say which are ready to use (iOS; it
 * says when asked to start), so several are tried in turn.
 */
export function chooseLanguage(phone: string | null | undefined, supported: readonly string[], installed: readonly string[] | null): LanguageChoice {
  const want = phone || DEFAULT_LANGUAGE;
  if (!installed) {
    const tries = [closest(want, supported), closest(DEFAULT_LANGUAGE, supported), closest("en-US", supported)];
    const languages = [...new Set(tries.filter((t): t is string => !!t))];
    return { kind: "use", languages: languages.length ? languages : [DEFAULT_LANGUAGE] };
  }
  const ready = closest(want, installed);
  if (ready) return { kind: "use", languages: [ready] };
  const can = closest(want, supported);
  if (can) return { kind: "download", language: can };
  const english = closest(DEFAULT_LANGUAGE, installed);
  if (english) return { kind: "use", languages: [english] };
  return { kind: "download", language: closest(DEFAULT_LANGUAGE, supported) ?? DEFAULT_LANGUAGE };
}

/** "English (Australia)", or the tag where the phone can't name it. */
export function languageName(tag: string): string {
  if (tag.replace("_", "-") === DEFAULT_LANGUAGE) return "English (Australia)";
  try {
    const names = new (Intl as unknown as { DisplayNames: new (l: string[], o: { type: string }) => { of(t: string): string | undefined } }).DisplayNames(["en"], { type: "language" });
    return names.of(tag.replace("_", "-")) ?? tag;
  } catch {
    return tag;
  }
}

// ── Problems ────────────────────────────────────────────────────────────────

/** Android: only where the phone's own on-device recogniser exists. Never a fallback that might use the internet. */
export function androidCanListen(apiLevel: number, hasOnDeviceRecogniser: boolean): boolean {
  return apiLevel >= ANDROID_MIN_API && hasOnDeviceRecogniser;
}

export type Problem =
  | { kind: "unsupported" }
  | { kind: "denied" }
  | { kind: "dictationOff" }
  | { kind: "download"; language: string }
  | { kind: "downloading"; language: string }
  | { kind: "nothingHeard" }
  | { kind: "microphone" };

export interface ProblemText {
  title: string;
  message: string;
  action: "settings" | "download" | "retry" | null;
  actionLabel: string | null;
}

export function problemText(p: Problem, platform: "ios" | "android"): ProblemText {
  switch (p.kind) {
    case "unsupported":
      return {
        title: "This phone can't do this offline",
        message: "Speaking a note needs speech recognition that runs on the phone itself, and this phone doesn't have it. JustNoted never sends your voice anywhere, so there's no online version.",
        action: null,
        actionLabel: null,
      };
    case "denied":
      return {
        title: platform === "ios" ? "JustNoted can't hear you yet" : "JustNoted can't use the microphone",
        message:
          platform === "ios"
            ? "To speak a note, allow Microphone and Speech Recognition for JustNoted in Settings. Audio stays on this phone."
            : "To speak a note, allow Microphone for JustNoted in Settings › Permissions. Audio stays on this phone.",
        action: "settings",
        actionLabel: "Open Settings",
      };
    case "dictationOff":
      return {
        title: "Dictation is off or not ready",
        message: "Turn on Enable Dictation in Settings › General › Keyboard, and let your language finish downloading there. Then try again.",
        action: "retry",
        actionLabel: "Try again",
      };
    case "download":
      return {
        title: `${languageName(p.language)} isn't on this phone yet`,
        message: "Your phone can recognise it without the internet once its language pack is downloaded. You only do this once.",
        action: "download",
        actionLabel: "Download",
      };
    case "downloading":
      return {
        title: "Downloading the language pack",
        message: `Your phone is getting ${languageName(p.language)}. Try again when it has finished.`,
        action: "retry",
        actionLabel: "Try again",
      };
    case "nothingHeard":
      return { title: "No words heard", message: "Nothing was saved. Try again a little closer to the phone.", action: "retry", actionLabel: "Try again" };
    case "microphone":
      return { title: "Couldn't listen", message: "Another app may be using the microphone. Close it and try again.", action: "retry", actionLabel: "Try again" };
  }
}

/** What a recogniser's error means for the session. */
export type ErrorMeaning =
  /** Silence, a hiccup: listen again. */
  | "again"
  /** This language isn't recognised on the phone: try the next. */
  | "language"
  /** A phone call took the microphone. */
  | "interrupted"
  | "denied"
  | "dictationOff"
  | "microphone"
  /** Our own cancel. */
  | "ignore";

export function errorMeaning(code: string, message: string): ErrorMeaning {
  switch (code) {
    case "aborted":
      return "ignore";
    case "not-allowed":
      // iOS says this too when the language has no on-device model.
      return /on-device/i.test(message) ? "language" : "denied";
    case "language-not-supported":
      return "language";
    case "service-not-allowed":
      return /permission/i.test(message) ? "denied" : "dictationOff";
    case "interrupted":
      return "interrupted";
    case "audio-capture":
      return "microphone";
    default:
      // no-speech, speech-timeout, busy, client, network (the link to the phone's own service), unknown…
      return "again";
  }
}
