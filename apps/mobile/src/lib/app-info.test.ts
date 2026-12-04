import { describe, expect, it } from "vitest";
import { ABOUT_LINKS, aboutLinkUrl, commitLine, versionLine } from "./app-info";

describe("Settings › About version line", () => {
  it("version and build only (the commit is in the Testing menu)", () => {
    expect(versionLine({ version: "0.4.2", build: 9 })).toBe("Version 0.4.2 (build 9)");
    expect(versionLine({ version: "0.4.2", build: "9" })).toBe("Version 0.4.2 (build 9)");
    expect(versionLine({ version: "0.4.0" })).toBe("Version 0.4.0");
    expect(versionLine({})).toBe("Version ?");
    // An extra commit field is ignored.
    expect(versionLine({ version: "0.4.2", build: 9, commit: "abc1234" } as never)).toBe("Version 0.4.2 (build 9)");
  });

  it("commit line", () => {
    expect(commitLine("abc1234")).toBe("Commit abc1234");
    expect(commitLine(null)).toBe("Commit unknown");
  });
});

describe("About screen links", () => {
  it("privacy policy and support link to the website", () => {
    const by = Object.fromEntries(ABOUT_LINKS.map((l) => [l.key, aboutLinkUrl("https://justnoted.app/", l)]));
    expect(by.privacy).toBe("https://justnoted.app/privacy-policy");
    expect(by.support).toBe("https://justnoted.app/contact");
  });

  it("terms link to the website; licences open the app's own screen", () => {
    const by = Object.fromEntries(ABOUT_LINKS.map((l) => [l.key, aboutLinkUrl("https://justnoted.app", l)]));
    expect(by.terms).toBe("https://justnoted.app/terms");
    expect(by.licences).toBeNull();
    expect(ABOUT_LINKS.find((l) => l.key === "licences")?.route).toBe("/licences");
  });

  it("lists privacy, terms, support and licences once each", () => {
    expect(ABOUT_LINKS.map((l) => l.key).sort()).toEqual(["licences", "privacy", "support", "terms"]);
  });
});
