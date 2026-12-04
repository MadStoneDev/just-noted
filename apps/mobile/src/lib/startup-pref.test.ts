import { describe, expect, it } from "vitest";
import { cachedOnOpen, launchesFresh } from "./startup-pref";

describe("startup pref (app)", () => {
  it("reopens the last note unless the account chose Start fresh", () => {
    expect(cachedOnOpen(null)).toBe("last");
    expect(cachedOnOpen("junk")).toBe("last");
    expect(cachedOnOpen("fresh")).toBe("fresh");
  });
  it("starts fresh only for a signed-in account with that choice", () => {
    expect(launchesFresh(true, "fresh")).toBe(true);
    expect(launchesFresh(true, "last")).toBe(false);
    expect(launchesFresh(false, "fresh")).toBe(false);
  });
});
