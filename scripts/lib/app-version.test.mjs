import { describe, expect, it } from "vitest";
import { addChangelogEntry, addChangelogLine, bumpVersion, hasProdApk, localDate, PLAY_NOTES_MAX, playReleaseNotes, tagFor, versionSection } from "./app-version.mjs";

const LOG = `# Changelog\n\nIntro.\n\n## 0.4.0 (2026-12-03)\n\n- Chat.\n\n## 0.3.0 (2026-12-01)\n\n- Notebooks.\n`;

describe("app versions", () => {
  it("minor per milestone, patch per fix build", () => {
    expect(bumpVersion("0.4.0", "patch")).toBe("0.4.1");
    expect(bumpVersion("0.4.3", "minor")).toBe("0.5.0");
    expect(() => bumpVersion("0.4", "patch")).toThrow();
    expect(() => bumpVersion("0.4.0", "major")).toThrow();
    expect(tagFor("0.4.1")).toBe("app-v0.4.1");
  });

  it("a new heading goes on top, newest first; never twice", () => {
    const out = addChangelogEntry(LOG, "0.4.1", "2026-12-04", ["Fix A."]);
    expect(out.indexOf("## 0.4.1 (2026-12-04)")).toBeLessThan(out.indexOf("## 0.4.0"));
    expect(out).toContain("## 0.4.1 (2026-12-04)\n\n- Fix A.\n\n## 0.4.0");
    expect(out.startsWith("# Changelog\n\nIntro.\n\n## 0.4.1")).toBe(true);
    expect(() => addChangelogEntry(out, "0.4.1", "x")).toThrow(/already/);
  });

  it("lines are added under their version, replacing an empty placeholder", () => {
    const empty = addChangelogEntry(LOG, "0.4.1", "2026-12-04");
    const out = addChangelogLine(empty, "0.4.1", "Build 2 (APK).");
    expect(out).toContain("## 0.4.1 (2026-12-04)\n\n- Build 2 (APK).\n\n## 0.4.0");
    const two = addChangelogLine(out, "0.4.1", "Another.");
    expect(two).toContain("- Build 2 (APK).\n- Another.\n\n## 0.4.0");
    expect(addChangelogLine(LOG, "0.3.0", "Late.")).toMatch(/- Notebooks\.\n- Late\.\n$/);
    expect(() => addChangelogLine(LOG, "9.9.9", "x")).toThrow();
  });

  it("one production APK per version: the build script reads the CHANGELOG", () => {
    const built = addChangelogLine(addChangelogEntry(LOG, "0.4.1", "2026-12-04", ["Fix A."]), "0.4.1", "Android APK build 2 (prod) from abc1234, 2026-12-04.");
    expect(hasProdApk(versionSection(built, "0.4.1"))).toBe(true);
    expect(hasProdApk(versionSection(built, "0.4.0"))).toBe(false);
    expect(hasProdApk(versionSection(addChangelogLine(LOG, "0.4.0", "Android APK build 3 (lan) from x, d."), "0.4.0"))).toBe(false);
    expect(versionSection(LOG, "9.9.9")).toBeNull();
  });

  it("dates are local, not UTC", () => {
    expect(localDate(new Date(2026, 11, 3, 8, 30))).toBe("2026-12-03");
    expect(localDate(new Date(2026, 0, 9, 0, 5))).toBe("2026-01-09");
  });
});

describe("Google Play release notes", () => {
  const section = `\n\n- Sheets move up with the keyboard.\n- Titles sync live.\n- Android APK build 9 (prod) from 5101026, 2026-12-05.\n- Android build 10 (prod) from abc1234, 2026-12-06: APK and App Bundle.\n- Uploaded to Google Play internal testing (build 10), 2026-12-06.\n`;
  it("the version's changes, not its build records", () => {
    expect(playReleaseNotes(section)).toBe("• Sheets move up with the keyboard.\n• Titles sync live.");
  });
  it("whole lines within Play's 500 characters", () => {
    const many = Array.from({ length: 20 }, (_, i) => `- Change number ${i} with a fair amount of words in it.`).join("\n");
    const notes = playReleaseNotes(many);
    expect(notes.length).toBeLessThanOrEqual(PLAY_NOTES_MAX);
    expect(notes.endsWith("• …and smaller fixes.")).toBe(true);
    expect(notes.split("\n").every((l) => l.startsWith("• "))).toBe(true);
    const one = playReleaseNotes(`- ${"x".repeat(900)}`);
    expect(one.length).toBe(PLAY_NOTES_MAX);
  });
  it("a production build is recognised in either line format", () => {
    expect(hasProdApk("- Android APK build 9 (prod) from x")).toBe(true);
    expect(hasProdApk("- Android build 10 (prod) from x: APK and App Bundle")).toBe(true);
    expect(hasProdApk("- Android App Bundle build 7 (prod, for Google Play)")).toBe(false);
    expect(hasProdApk("- Android APK build 3 (lan) from x")).toBe(false);
  });
});
