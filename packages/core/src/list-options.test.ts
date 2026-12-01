import { describe, expect, it } from "vitest";
import type { CombinedNote } from "./combined-notes";
import type { Tag } from "./tag";
import {
  activeFilterCount,
  listPrefKey,
  myTags,
  parseSortBy,
  parseTagIds,
  PINNED_OPTIONS,
  reorderManual,
  searchTags,
  SORT_OPTIONS,
  SOURCE_OPTIONS,
  tagChoices,
} from "./list-options";

const tag = (id: string, name = id): Tag => ({ id, name, owner: "me", color: "#000", createdAt: 0 });
const note = (id: string, order: number, isPinned = false) => ({ id, order, isPinned }) as CombinedNote;

describe("options", () => {
  it("the same names in the same order on web and app", () => {
    expect(SORT_OPTIONS.map((o) => o.label)).toEqual(["Manual", "Last edited", "Created", "Title A–Z", "Notebook"]);
    expect(SOURCE_OPTIONS.map((o) => o.label)).toEqual(["All", "Local", "Cloud"]);
    expect(PINNED_OPTIONS.map((o) => o.label)).toEqual(["All", "Pinned", "Unpinned"]);
  });
  it("defaults and parsing", () => {
    expect(parseSortBy(null)).toBe("manual");
    expect(parseSortBy("notebook")).toBe("notebook");
    expect(parseSortBy("bogus")).toBe("manual");
    expect(parseTagIds('["a",1,"b"]')).toEqual(["a", "b"]);
    expect(parseTagIds("nope")).toEqual([]);
    expect(listPrefKey("sort", null)).toBe("justnoted_sort:guest");
    expect(listPrefKey("tags", "u1")).toBe("justnoted_tags:u1");
  });
  it("the badge counts everything off its default", () => {
    expect(activeFilterCount({ sort: "manual", source: "all", pinned: "all", tagIds: [] })).toBe(0);
    expect(activeFilterCount({ sort: "title", source: "cloud", pinned: "pinned", tagIds: ["a", "b"] })).toBe(5);
  });
});

describe("tags", () => {
  const tags = [tag("work"), tag("home"), tag("sharedOnly", "Shared only"), tag("fresh"), tag("both")];
  const noteTags = { n1: ["work", "both"], n2: ["work"], n3: ["home"] };
  it("my tags: not the ones only on notes shared with me", () => {
    expect(myTags(tags, noteTags, ["n1", "n2", "n3"], ["sharedOnly", "both"]).map((t) => t.id)).toEqual(["work", "home", "fresh", "both"]);
  });
  it("most used first; in a notebook only tags used there", () => {
    const three = [tag("work"), tag("home"), tag("fresh")];
    expect(tagChoices(three, noteTags, ["n1", "n2", "n3"], { inNotebook: false, selected: [] }).map((c) => [c.tag.id, c.count])).toEqual([
      ["work", 2],
      ["home", 1],
      ["fresh", 0],
    ]);
    expect(tagChoices(three, noteTags, ["n3"], { inNotebook: true, selected: ["fresh"] }).map((c) => c.tag.id)).toEqual(["home", "fresh"]);
    expect(searchTags(tagChoices(tags, noteTags, [], { inNotebook: false, selected: [] }), "SHA").map((c) => c.tag.id)).toEqual(["sharedOnly"]);
  });
});

describe("reorderManual", () => {
  const list = [note("p1", 1, true), note("a", 2), note("b", 3), note("c", 4)];
  it("moves a note and renumbers 1…n, returning only changes", () => {
    expect(reorderManual(list, "c", "a")).toEqual([
      { id: "c", order: 2 },
      { id: "a", order: 3 },
      { id: "b", order: 4 },
    ]);
  });
  it("never uses order 0, even from an unnumbered list", () => {
    const raw = [note("x", 0), note("y", 0)];
    expect(reorderManual(raw, "y", "x")).toEqual([
      { id: "y", order: 1 },
      { id: "x", order: 2 },
    ]);
  });
  it("pinned and unpinned stay in their groups", () => {
    expect(reorderManual(list, "c", "p1")).toEqual([
      { id: "c", order: 2 },
      { id: "a", order: 3 },
      { id: "b", order: 4 },
    ]);
    expect(reorderManual(list, "p1", "c")).toEqual([]);
  });
  it("no move: nothing", () => {
    expect(reorderManual(list, "a", "a")).toEqual([]);
    expect(reorderManual(list, "zz", "a")).toEqual([]);
  });
});
