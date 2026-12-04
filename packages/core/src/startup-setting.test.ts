import { describe, expect, it } from "vitest";
import { sanitizeOnOpen, withOnOpen } from "./startup-setting";

describe("startup setting", () => {
  it("defaults to reopening the last note", () => {
    expect(sanitizeOnOpen(undefined)).toBe("last");
    expect(sanitizeOnOpen({})).toBe("last");
    expect(sanitizeOnOpen({ startup: { onOpen: "bogus" } })).toBe("last");
  });
  it("reads a stored choice", () => {
    expect(sanitizeOnOpen({ startup: { onOpen: "fresh" } })).toBe("fresh");
    expect(sanitizeOnOpen({ startup: { onOpen: "last" } })).toBe("last");
  });
  it("merges without losing other settings", () => {
    const next = withOnOpen({ notifications: { a: 1 }, editor: { spellcheck: false }, startup: { other: true } }, "fresh");
    expect(next).toEqual({ notifications: { a: 1 }, editor: { spellcheck: false }, startup: { other: true, onOpen: "fresh" } });
    expect(withOnOpen(null, "last")).toEqual({ startup: { onOpen: "last" } });
  });
});
