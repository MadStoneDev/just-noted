import { describe, expect, it } from "vitest";
import { speakNoteOn } from "@/lib/speak-note";

describe("speakNoteOn", () => {
  it("off in production unless SPEAK_NOTE=1", () => {
    expect(speakNoteOn({ NODE_ENV: "production" })).toBe(false);
    expect(speakNoteOn({ NODE_ENV: "production", SPEAK_NOTE: "" })).toBe(false);
    expect(speakNoteOn({ NODE_ENV: "production", SPEAK_NOTE: "0" })).toBe(false);
    expect(speakNoteOn({ NODE_ENV: "production", SPEAK_NOTE: "true" })).toBe(false);
    expect(speakNoteOn({ NODE_ENV: "production", SPEAK_NOTE: "1" })).toBe(true);
  });
  it("on under next dev, unless turned off", () => {
    expect(speakNoteOn({ NODE_ENV: "development" })).toBe(true);
    expect(speakNoteOn({ NODE_ENV: "development", SPEAK_NOTE: "" })).toBe(true);
    expect(speakNoteOn({ NODE_ENV: "development", SPEAK_NOTE: "0" })).toBe(false);
  });
});
