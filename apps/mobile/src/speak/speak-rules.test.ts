import { describe, expect, it } from "vitest";
import {
  androidCanListen, chooseLanguage, closest, errorMeaning, hearWords, languageName, levelOf, LEVEL_BARS, LIMIT_MS, limitWarning,
  NO_WORDS, problemText, pushLevel, settleWords, timerLabel, WARN_MS, wordsText, wordsToMarkdown, type Words, keepWhere, wordsGoTo } from "./speak-rules";

const hear = (events: [string, boolean?][], from: Words = NO_WORDS) => events.reduce((w, [t, f]) => hearWords(w, t, !!f), from);
const heard = (events: [string, boolean?][]) => wordsText(hear(events));

describe("the limit", () => {
  it("shows minutes and seconds, never past 5:00", () => {
    expect(timerLabel(0)).toBe("0:00");
    expect(timerLabel(65_900)).toBe("1:05");
    expect(timerLabel(LIMIT_MS + 400)).toBe("5:00");
  });
  it("warns from 4:30", () => {
    expect(WARN_MS).toBe(270_000);
    expect(limitWarning(WARN_MS - 1)).toBeNull();
    expect(limitWarning(WARN_MS)).toBe("30 seconds left");
    expect(limitWarning(LIMIT_MS - 900)).toBe("1 second left");
  });
});

describe("the words", () => {
  it("a growing guess replaces itself; its final version is kept; the next stretch follows", () => {
    expect(heard([["buy"], ["by milk"], ["Buy milk.", true], ["and"], ["and eggs"]])).toBe("Buy milk. and eggs");
  });
  it("finals with a leading space (iOS 18) join with one space", () => {
    expect(heard([["One two.", true], [" Three four.", true]])).toBe("One two. Three four.");
  });
  it("the same final twice is one; said again for real, it's two", () => {
    expect(heard([["Yes.", true], ["Yes.", true]])).toBe("Yes.");
    expect(heard([["Yes.", true], ["yes"], ["Yes.", true]])).toBe("Yes. Yes.");
  });
  it("a guess that starts again after a pause (older iOS) keeps the words before it", () => {
    expect(heard([["call the plumber about the tap"], ["and"], ["and the bathroom light"]])).toBe("call the plumber about the tap and the bathroom light");
    expect(heard([["buy milk"], ["and"], ["and eggs"]])).toBe("buy milk and eggs");
    expect(heard([["one two three four"], ["five"], ["five six seven eight"], ["nine"], ["nine ten"]])).toBe("one two three four five six seven eight nine ten");
  });
  it("…and its final, whether for the new stretch or for everything", () => {
    expect(heard([["call the plumber today"], ["and"], ["And the light.", true]])).toBe("call the plumber today And the light.");
    expect(heard([["call the plumber today"], ["and"], ["Call the plumber today and the light.", true]])).toBe("Call the plumber today and the light.");
    expect(heard([["call the plumber today please"], ["Thanks.", true]])).toBe("call the plumber today please Thanks.");
  });
  it("a guess that only wobbles isn't repeated", () => {
    expect(heard([["we should all meet on"], ["we should"], ["we should all meet on monday"]])).toBe("we should all meet on monday");
    expect(heard([["some one"], ["someone"]])).toBe("someone");
  });
  it("an empty result never takes words away", () => {
    expect(heard([["keep this"], [""]])).toBe("keep this");
    expect(heard([["keep this"], ["", true]])).toBe("keep this");
  });
  it("a recogniser that stops without a final: the guess is kept", () => {
    const w = settleWords(hear([["First part.", true], ["second part"]]));
    expect(wordsText(hear([["Third."]], w))).toBe("First part. second part Third.");
  });
  it("no spaces are put into Japanese, Chinese or Thai", () => {
    expect(heard([["牛乳を買う。", true], ["卵も"]])).toBe("牛乳を買う。卵も");
    expect(heard([["今日は牛乳を買う"], ["卵"], ["卵も買う"]])).toBe("今日は牛乳を買う卵も買う");
  });
});

describe("wordsToMarkdown", () => {
  it("spoken words never turn into formatting", () => {
    expect(wordsToMarkdown("# one * two_three [x](y) <b>")).toBe("\\# one \\* two\\_three \\[x\\](y) \\<b\\>");
    expect(wordsToMarkdown("1. milk")).toBe("1\\. milk");
    expect(wordsToMarkdown("- milk")).toBe("\\- milk");
    expect(wordsToMarkdown("3.5 metres, 2 litres")).toBe("3.5 metres, 2 litres");
    expect(wordsToMarkdown(" Plain  words. ")).toBe("Plain words.");
  });
});

describe("the level meter", () => {
  it("maps the recogniser's -2…10 and keeps the last bars", () => {
    expect([levelOf(-2), levelOf(5), levelOf(12), levelOf(NaN)]).toEqual([0, 0.5, 1, 0]);
    expect(pushLevel(new Array(LEVEL_BARS).fill(0), 1)).toHaveLength(LEVEL_BARS);
    expect(pushLevel([0], 1)).toEqual([0, 1]);
  });
});

describe("chooseLanguage", () => {
  it("the phone's language when it's ready", () => {
    expect(chooseLanguage("fr-FR", ["en-US", "fr-FR"], ["en-US", "fr-FR"])).toEqual({ kind: "use", languages: ["fr-FR"] });
    expect(chooseLanguage("en-AU", ["en_AU"], ["en_AU"])).toEqual({ kind: "use", languages: ["en_AU"] });
  });
  it("English (Australia) when the phone has none we can read", () => {
    expect(chooseLanguage(null, ["en-US", "en-AU"], ["en-US", "en-AU"])).toEqual({ kind: "use", languages: ["en-AU"] });
    expect(chooseLanguage(null, [], null)).toEqual({ kind: "use", languages: ["en-AU"] });
  });
  it("another kind of the same language that's ready, before a download", () => {
    expect(chooseLanguage("en-NZ", ["en-US", "en-AU", "en-NZ"], ["en-US"])).toEqual({ kind: "use", languages: ["en-US"] });
  });
  it("Android: a language the phone can download is offered, not swapped for English", () => {
    expect(chooseLanguage("de-DE", ["en-US", "de-DE"], ["en-US"])).toEqual({ kind: "download", language: "de-DE" });
  });
  it("a language this phone can't recognise at all: English", () => {
    expect(chooseLanguage("mi-NZ", ["en-US", "en-AU"], ["en-AU"])).toEqual({ kind: "use", languages: ["en-AU"] });
    expect(chooseLanguage("mi-NZ", ["en-AU"], [])).toEqual({ kind: "download", language: "en-AU" });
    expect(chooseLanguage("mi-NZ", [], [])).toEqual({ kind: "download", language: "en-AU" });
  });
  it("iOS: tries the phone's language, then Australian, then American English", () => {
    expect(chooseLanguage("fr-CA", ["en-US", "en-AU", "fr-FR", "fr-CA"], null)).toEqual({ kind: "use", languages: ["fr-CA", "en-AU", "en-US"] });
    expect(chooseLanguage("en-AU", ["en-US", "en-AU"], null)).toEqual({ kind: "use", languages: ["en-AU", "en-US"] });
  });
  it("matches Chinese and tags with a script", () => {
    expect(closest("zh-Hans-CN", ["zh-TW", "cmn-Hans-CN"])).toBe("cmn-Hans-CN");
  });
  it("names languages", () => {
    expect(languageName("en-AU")).toBe("English (Australia)");
    expect(languageName("en_AU")).toBe("English (Australia)");
  });
});

describe("problems", () => {
  it("Android only listens with the phone's own on-device recogniser (Android 13+)", () => {
    expect(androidCanListen(32, true)).toBe(false);
    expect(androidCanListen(33, false)).toBe(false);
    expect(androidCanListen(33, true)).toBe(true);
  });
  it("tells a missing on-device model from a refused permission", () => {
    expect(errorMeaning("not-allowed", "On-device recognition is unavailable for this locale.")).toBe("language");
    expect(errorMeaning("not-allowed", "Permissions not granted")).toBe("denied");
    expect(errorMeaning("service-not-allowed", "Siri and Dictation are disabled")).toBe("dictationOff");
    expect(errorMeaning("no-speech", "")).toBe("again");
    expect(errorMeaning("interrupted", "")).toBe("interrupted");
    expect(errorMeaning("aborted", "")).toBe("ignore");
  });
  it("denied offers Settings; unsupported offers nothing (no online version)", () => {
    expect(problemText({ kind: "denied" }, "ios")).toMatchObject({ action: "settings" });
    expect(problemText({ kind: "denied" }, "ios").message).toContain("Speech Recognition");
    expect(problemText({ kind: "denied" }, "android").message).not.toContain("Speech Recognition");
    expect(problemText({ kind: "unsupported" }, "android").action).toBeNull();
    expect(problemText({ kind: "download", language: "en-AU" }, "android").title).toContain("English (Australia)");
  });
});

describe("where the words go", () => {
  it("a shared note says the words are shared, including when the 5 minutes save them", () => {
    expect(wordsGoTo("shared")).toMatch(/shared with the people in this note/);
    expect(wordsGoTo("shared")).toMatch(/5 minutes/);
    expect(wordsGoTo("account")).toMatch(/your account/);
    expect(wordsGoTo("phone")).toMatch(/only on this phone/);
  });
  it("words that couldn't go in keep their note's storage", () => {
    expect(keepWhere({ place: "phone", accountId: "a" }, "a")).toBe("phone"); // signed in, a phone-only note
    expect(keepWhere({ place: "phone", accountId: null }, null)).toBe("phone");
    expect(keepWhere({ place: "account", accountId: "a" }, "a")).toBe("account");
  });
  it("never into another account: signed out or switched meanwhile, they stay on the phone", () => {
    expect(keepWhere({ place: "account", accountId: "a" }, "b")).toBe("phone");
    expect(keepWhere({ place: "account", accountId: "a" }, null)).toBe("phone");
    expect(keepWhere({ place: "phone", accountId: null }, "b")).toBe("phone");
  });
});
