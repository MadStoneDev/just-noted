import { describe, expect, it } from "vitest";
import { activeFilterCount, DEFAULT_SORT, parseSortBy, SORT_OPTIONS } from "./list-filter";

describe("the app uses the web's list options", () => {
  it("Manual first and the default; five sorts", () => {
    expect(DEFAULT_SORT).toBe("manual");
    expect(SORT_OPTIONS.map((o) => o.value)).toEqual(["manual", "edited", "created", "title", "notebook"]);
    expect(parseSortBy("edited")).toBe("edited");
  });
  it("badge", () => {
    expect(activeFilterCount({ sort: "manual", source: "local", pinned: "all", tagIds: ["t"] })).toBe(2);
  });
});
