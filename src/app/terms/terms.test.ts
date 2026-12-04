import { describe, expect, it } from "vitest";
import { TERMS_LAST_UPDATED, TERMS_PLACEHOLDER, TERMS_SECTIONS } from "./terms-content";

describe("terms content", () => {
  it("is either the clearly marked placeholder or dated real terms", () => {
    expect(TERMS_SECTIONS.length).toBeGreaterThan(0);
    if (TERMS_PLACEHOLDER) expect(TERMS_SECTIONS[0].heading).toBe("Placeholder");
    else expect(TERMS_LAST_UPDATED).toBeTruthy();
  });
});
