import { describe, expect, it } from "vitest";
import type { Tag } from "@justnoted/core";
import { activeFilterCount, myTags, parseSort, searchTags, tagChoices } from "./list-filter";

const tag = (id: string, name = id): Tag => ({ id, name, owner: "me", color: "#000", createdAt: 0 });
const tags = [tag("work"), tag("home"), tag("sharedOnly", "Shared only"), tag("fresh"), tag("both")];
const noteTags = { n1: ["work", "both"], n2: ["work"], n3: ["home"] };

describe("myTags", () => {
  it("drops tags used only on notes shared with me", () => {
    const mine = myTags(tags, noteTags, ["n1", "n2", "n3"], ["sharedOnly", "both"]);
    expect(mine.map((t) => t.id)).toEqual(["work", "home", "fresh", "both"]);
  });
});

describe("tagChoices", () => {
  it("most used first, then by name", () => {
    const list = tagChoices([tag("work"), tag("home"), tag("fresh")], noteTags, ["n1", "n2", "n3"], { inNotebook: false, selected: [] });
    expect(list.map((c) => [c.tag.id, c.count])).toEqual([["work", 2], ["home", 1], ["fresh", 0]]);
  });
  it("in a notebook: only tags used there, plus chosen ones", () => {
    const list = tagChoices([tag("work"), tag("home"), tag("fresh")], noteTags, ["n3"], { inNotebook: true, selected: ["fresh"] });
    expect(list.map((c) => c.tag.id)).toEqual(["home", "fresh"]);
  });
  it("search", () => {
    const list = tagChoices(tags, noteTags, ["n1"], { inNotebook: false, selected: [] });
    expect(searchTags(list, "SHA").map((c) => c.tag.id)).toEqual(["sharedOnly"]);
  });
});

describe("sort and badge", () => {
  it("defaults to last edited; the badge counts tags and a non-default sort", () => {
    expect(parseSort(null)).toBe("edited");
    expect(parseSort("title")).toBe("title");
    expect(parseSort("manual")).toBe("edited");
    expect(activeFilterCount("edited", [])).toBe(0);
    expect(activeFilterCount("title", ["a", "b"])).toBe(3);
  });
});
