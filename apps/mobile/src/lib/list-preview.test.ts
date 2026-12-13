import { describe, it, expect } from "vitest";
import { listPreview } from "./list-preview";

describe("listPreview", () => {
  it("leaves out the heading that repeats the title and separates blocks", () => {
    const lisbon = { title: "Lisbon in May", contentFormat: "markdown" as const, content: "# Lisbon in May\n\nSeven days, no rush.\n\n## Places\n\n- Alfama" };
    expect(listPreview(lisbon, 160)).toBe("Seven days, no rush. · Places · Alfama");
  });
  it("a note starting with its sections: the heading stays, set apart from the list", () => {
    const weekly = { title: "Weekly review", contentFormat: "markdown" as const, content: "## Wins\n\n- Sent the first draft\n- Booked flights" };
    expect(listPreview(weekly, 160)).toBe("Wins · Sent the first draft · Booked flights");
  });
  it("cuts at the length", () => {
    expect(listPreview({ title: "x", contentFormat: "markdown", content: "abcdef" }, 3)).toBe("abc…");
  });
});
