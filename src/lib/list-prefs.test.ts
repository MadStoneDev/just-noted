// @vitest-environment jsdom
// Sort + tag filter remembered per account (not per browser), and the store
// loading/saving them once the account is known.
import { describe, it, expect, beforeEach } from "vitest";
import { LEGACY_SORT_KEY, readListPrefs, writeListSort, writeListTags } from "./list-prefs";
import { useNotesStore } from "@/stores/notes-store";
import type { Tag } from "@/types/tag";

const tag = (id: string): Tag => ({ id, name: id, owner: "me", color: "#000", createdAt: 0 });

beforeEach(() => {
  localStorage.clear();
  useNotesStore.setState({ listPrefsAccount: undefined, sortBy: "manual", filterTagIds: [], tags: [] });
});

describe("readListPrefs", () => {
  it("defaults to Manual and no tags", () => {
    expect(readListPrefs("u1")).toEqual({ sortBy: "manual", filterTagIds: [] });
    expect(readListPrefs(null)).toEqual({ sortBy: "manual", filterTagIds: [] });
  });

  it("keeps each account's own choices (guest separate)", () => {
    writeListSort("u1", "title");
    writeListTags("u1", ["a"]);
    writeListSort(null, "created");
    expect(localStorage.getItem("justnoted_sort:u1")).toBe("title");
    expect(localStorage.getItem("justnoted_tags:u1")).toBe('["a"]');
    expect(localStorage.getItem("justnoted_sort:guest")).toBe("created");
    expect(readListPrefs("u1")).toEqual({ sortBy: "title", filterTagIds: ["a"] });
    expect(readListPrefs("u2")).toEqual({ sortBy: "manual", filterTagIds: [] });
    expect(readListPrefs(null).sortBy).toBe("created");
  });

  it("moves the old per-browser sort into the first account once, then drops it", () => {
    localStorage.setItem(LEGACY_SORT_KEY, "edited");
    expect(readListPrefs("u1").sortBy).toBe("edited");
    expect(localStorage.getItem(LEGACY_SORT_KEY)).toBeNull();
    expect(readListPrefs("u2").sortBy).toBe("manual");
  });

  it("never overwrites an account's own sort with the old one", () => {
    writeListSort("u1", "notebook");
    localStorage.setItem(LEGACY_SORT_KEY, "edited");
    expect(readListPrefs("u1").sortBy).toBe("notebook");
    expect(localStorage.getItem(LEGACY_SORT_KEY)).toBeNull();
  });

  it("ignores junk", () => {
    localStorage.setItem("justnoted_sort:u1", "bogus");
    localStorage.setItem("justnoted_tags:u1", "{nope");
    expect(readListPrefs("u1")).toEqual({ sortBy: "manual", filterTagIds: [] });
  });
});

describe("notes store", () => {
  it("loads the account's choices and saves changes under its keys", () => {
    writeListSort("u1", "title");
    writeListTags("u1", ["t1"]);
    const s = useNotesStore.getState();
    s.loadListPrefs("u1");
    expect(useNotesStore.getState().sortBy).toBe("title");
    expect(useNotesStore.getState().filterTagIds).toEqual(["t1"]);

    useNotesStore.getState().setSortBy("created");
    useNotesStore.getState().setFilterTagIds(["t1", "t2"]);
    expect(localStorage.getItem("justnoted_sort:u1")).toBe("created");
    expect(localStorage.getItem("justnoted_tags:u1")).toBe('["t1","t2"]');

    useNotesStore.getState().clearFilters();
    expect(localStorage.getItem("justnoted_tags:u1")).toBe("[]");
    // Sort is not a filter: Clear leaves it.
    expect(localStorage.getItem("justnoted_sort:u1")).toBe("created");
  });

  it("an account switch shows the other account's own choices", () => {
    writeListSort("u1", "title");
    writeListTags("u1", ["t1"]);
    useNotesStore.getState().loadListPrefs("u1");
    useNotesStore.getState().loadListPrefs("u2");
    expect(useNotesStore.getState().sortBy).toBe("manual");
    expect(useNotesStore.getState().filterTagIds).toEqual([]);
    useNotesStore.getState().setSortBy("edited");
    expect(localStorage.getItem("justnoted_sort:u1")).toBe("title");
    expect(localStorage.getItem("justnoted_sort:u2")).toBe("edited");
    // Signing out: the guest's own.
    useNotesStore.getState().loadListPrefs(null);
    expect(useNotesStore.getState().sortBy).toBe("manual");
  });

  it("loading the same account again keeps what's on screen", () => {
    useNotesStore.getState().loadListPrefs("u1");
    useNotesStore.setState({ sortBy: "title" }); // e.g. changed, not yet written
    useNotesStore.getState().loadListPrefs("u1");
    expect(useNotesStore.getState().sortBy).toBe("title");
  });

  it("writes nothing before the account is known", () => {
    useNotesStore.getState().setSortBy("title");
    useNotesStore.getState().setFilterTagIds(["x"]);
    expect(Object.keys({ ...localStorage })).toEqual([]);
  });

  it("drops a remembered tag that no longer exists once tags load", () => {
    writeListTags("u1", ["gone", "kept"]);
    useNotesStore.getState().loadListPrefs("u1");
    useNotesStore.getState().setTags([]); // a failed load: leave it
    expect(useNotesStore.getState().filterTagIds).toEqual(["gone", "kept"]);
    useNotesStore.getState().setTags([tag("kept")]);
    expect(useNotesStore.getState().filterTagIds).toEqual(["kept"]);
    expect(localStorage.getItem("justnoted_tags:u1")).toBe('["kept"]');
  });

  it("removing a tag also forgets it in the saved filter", () => {
    useNotesStore.getState().loadListPrefs("u1");
    useNotesStore.setState({ tags: [tag("a"), tag("b")] });
    useNotesStore.getState().setFilterTagIds(["a", "b"]);
    useNotesStore.getState().removeTag("a");
    expect(localStorage.getItem("justnoted_tags:u1")).toBe('["b"]');
  });

  it("counts shared-note tag uses one row at a time", () => {
    useNotesStore.getState().setSharedTagIds(["s"]);
    useNotesStore.getState().addSharedTagUse("s");
    useNotesStore.getState().removeSharedTagUse("s");
    expect(useNotesStore.getState().sharedTagIds).toEqual(["s"]);
    useNotesStore.getState().removeSharedTagUse("s");
    expect(useNotesStore.getState().sharedTagIds).toEqual([]);
  });
});
