import { describe, it, expect } from "vitest";
import { notesViewTagChoices, type NotesViewTagInput } from "./tag-list";
import type { CombinedNote } from "@/types/combined-notes";
import type { Notebook } from "@/types/notebook";
import type { Tag } from "@/types/tag";

const tag = (id: string, name = id): Tag => ({ id, name, owner: "me", color: "#000", createdAt: 0 });
const note = (id: string, notebookId: string | null = null, extra: Partial<CombinedNote> = {}) =>
  ({ id, notebookId, source: "supabase", isPinned: false, order: 1, title: id, content: "", deletedAt: null, ...extra }) as unknown as CombinedNote;
const nb = (id: string, parentId: string | null = null, extra: Partial<Notebook> = {}) =>
  ({ id, parentId, name: id, isHidden: false, showHiddenChildren: false, ...extra }) as unknown as Notebook;

const tags = [tag("work"), tag("home"), tag("sharedOnly"), tag("fresh"), tag("both"), tag("child")];
const notes = [note("n1", "nbA"), note("n2", "nbA"), note("n3", null), note("n4", "nbChild"), note("dead", "nbA", { deletedAt: 1 } as Partial<CombinedNote>)];
const noteTagMap = { n1: ["work", "both"], n2: ["work"], n3: ["home"], n4: ["child"], dead: ["fresh"] };
const notebooks = [nb("nbA"), nb("nbChild", "nbA"), nb("nbB")];
const base: NotesViewTagInput = {
  tags,
  noteTagMap,
  notes,
  notebooks,
  activeNotebookId: null,
  sharedTagIds: ["sharedOnly", "both"],
  selected: [],
};
const ids = (input: Partial<NotesViewTagInput>) => notesViewTagChoices({ ...base, ...input }).map((c) => c.tag.id);

describe("notesViewTagChoices", () => {
  it("All Notes: only my tags, most used first then by name", () => {
    // sharedOnly is only on notes shared with me; both is on one of mine too;
    // fresh is used nowhere live (a trashed note doesn't count).
    expect(ids({})).toEqual(["work", "both", "child", "home", "fresh"]);
  });

  it("a shared-only tag stays listed while it's chosen", () => {
    expect(ids({ selected: ["sharedOnly"] })).toContain("sharedOnly");
  });

  it("in a notebook: only tags its notes (and sub-notebooks') use, plus chosen ones", () => {
    expect(ids({ activeNotebookId: "nbA" })).toEqual(["work", "both", "child"]);
    expect(ids({ activeNotebookId: "nbA", selected: ["home"] })).toEqual(["work", "both", "child", "home"]);
    expect(ids({ activeNotebookId: "nbB" })).toEqual([]);
  });

  it("Loose notes: tags on notes without a notebook", () => {
    expect(ids({ activeNotebookId: "loose" })).toEqual(["home"]);
  });

  it("a hidden sub-notebook's notes don't count inside its parent", () => {
    const hidden = [nb("nbA"), nb("nbChild", "nbA", { isHidden: true }), nb("nbB")];
    expect(ids({ activeNotebookId: "nbA", notebooks: hidden })).toEqual(["work", "both"]);
  });

  it("counts are per scope", () => {
    const c = notesViewTagChoices({ ...base, activeNotebookId: "nbA" });
    expect(c.map((x) => [x.tag.id, x.count])).toEqual([
      ["work", 2],
      ["both", 1],
      ["child", 1],
    ]);
  });
});
