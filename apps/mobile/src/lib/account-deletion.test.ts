import { describe, expect, it } from "vitest";
import { confirmMatches, purgeDateText, storeWarning } from "./account-deletion";

describe("account deletion (app)", () => {
  it("needs the account email typed", () => {
    expect(confirmMatches(" Me@X.test ", "me@x.test")).toBe(true);
    expect(confirmMatches("", "")).toBe(false);
    expect(confirmMatches("other@x.test", "me@x.test")).toBe(false);
  });

  it("warns store subscribers that deleting doesn't cancel the store plan", () => {
    expect(storeWarning({ tier: "scribe", owner: "play_store" }, "android")).toMatchObject({ manageHere: true });
    expect(storeWarning({ tier: "scribe", owner: "play_store" }, "ios")?.text).toMatch(/Google Play.*doesn't cancel/);
    expect(storeWarning({ tier: "scribe", owner: "app_store" }, "ios")).toMatchObject({ manageHere: true });
    expect(storeWarning({ tier: "scribe", owner: "stripe" }, "android")).toBeNull();
    expect(storeWarning({ tier: "draft", owner: "play_store" }, "android")).toBeNull();
    expect(storeWarning(null, "android")).toBeNull();
  });

  it("formats the purge date", () => {
    expect(purgeDateText("2027-01-13T12:00:00Z")).toMatch(/1[34] Jan 2027/);
    expect(purgeDateText(null)).toBe("");
  });
});
