import { describe, it, expect } from "vitest";
import { importedNote, readImportableFiles } from "./import-file";

describe("importedNote", () => {
  it("a file without its title inside: title from the name, body kept whole", () => {
    expect(importedNote("Groceries.md", "- milk\n- eggs\n")).toEqual({ title: "Groceries", content: "- milk\n- eggs\n" });
  });

  it("a single-note Markdown export: the heading becomes the title, exactly as written, and leaves the body", () => {
    expect(importedNote("lisbon-in-may.md", "# Lisbon in May\n\nSeven days, no rush.\n\n## Places\n")).toEqual({
      title: "Lisbon in May",
      content: "Seven days, no rush.\n\n## Places",
    });
    expect(importedNote("Belém.md", "# Belém\n\nx")).toEqual({ title: "Belém", content: "x" });
    expect(importedNote("bel-m-day-trip.mdx", "# Belém: day trip!\n\nx")).toEqual({ title: "Belém: day trip!", content: "x" });
  });

  it("an account ZIP export, including a name used twice and a long title cut short", () => {
    expect(importedNote("Weekly review (2).md", "# Weekly review\n\n## Wins")).toEqual({ title: "Weekly review", content: "## Wins" });
    const long = "A very long note title that goes on and on well past sixty characters";
    const slug = long.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
    expect(importedNote(`${slug}.md`, `# ${long}\n\nbody`)).toEqual({ title: long, content: "body" });
  });

  it("a plain-text export: the title line comes out", () => {
    expect(importedNote("packing-list.txt", "Packing list\n\nPassport\nCharger\n")).toEqual({ title: "Packing list", content: "Passport\nCharger" });
  });

  it("keeps a first line that isn't the title, a lower-level heading, and a text line with no gap after it", () => {
    expect(importedNote("notes.md", "# Something else\n\nx")).toEqual({ title: "notes", content: "# Something else\n\nx" });
    expect(importedNote("plan.md", "## Plan\n\nx")).toEqual({ title: "plan", content: "## Plan\n\nx" });
    expect(importedNote("plan.txt", "Plan\nstep one")).toEqual({ title: "plan", content: "Plan\nstep one" });
    expect(importedNote("plan.md", "Plan\n\nx")).toEqual({ title: "plan", content: "Plan\n\nx" });
  });

  it("reads files through readImportableFiles the same way", async () => {
    const f = new File(["# Story ideas\n\nA lighthouse keeper"], "story-ideas.md", { type: "text/markdown" });
    const r = await readImportableFiles([f]);
    expect(r.imported).toEqual([{ title: "Story ideas", content: "A lighthouse keeper" }]);
  });
});
