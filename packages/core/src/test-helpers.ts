// Test fixtures (not exported from the package index).
import type { CombinedNote } from "./combined-notes";
import type { Notebook } from "./notebook";

export function note(over: Partial<CombinedNote> & { id: string }): CombinedNote {
  return {
    author: "u1",
    title: over.id,
    content: "",
    isPinned: false,
    isPrivate: false,
    isCollapsed: false,
    order: 1,
    createdAt: 1000,
    updatedAt: 1000,
    source: "supabase",
    contentFormat: "markdown",
    notebookId: null,
    ...over,
  };
}

export function notebook(over: Partial<Notebook> & { id: string }): Notebook {
  return {
    owner: "u1",
    name: over.id,
    colour: "violet",
    cover: { type: "gradient" },
    description: null,
    goal: null,
    isPrivate: false,
    isPublished: false,
    sortIndex: 0,
    parentId: null,
    coverType: "color",
    coverValue: "",
    displayOrder: 0,
    wordGoal: 0,
    isHidden: false,
    showHiddenChildren: false,
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}
