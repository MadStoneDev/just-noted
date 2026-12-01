"use client";

import React, { useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useNotesStore } from "@/stores/notes-store";
import { searchTags, TAG_SEARCH_OVER } from "@justnoted/core/list-options";
import { notesViewTagChoices } from "@/lib/tag-list";

/** The tags the Notes view offers right now (see lib/tag-list). */
export function useNotesViewTagChoices() {
  const input = useNotesStore(
    useShallow((s) => ({
      tags: s.tags,
      noteTagMap: s.noteTagMap,
      notes: s.notes,
      notebooks: s.notebooks,
      activeNotebookId: s.activeNotebookId,
      sharedTagIds: s.sharedTagIds,
      selected: s.filterTagIds,
    })),
  );
  // useShallow keeps the same object while every slice is unchanged.
  return useMemo(() => notesViewTagChoices(input), [input]);
}

export default function TagFilter() {
  const filterTagIds = useNotesStore((s) => s.filterTagIds);
  const setFilterTagIds = useNotesStore((s) => s.setFilterTagIds);
  const choices = useNotesViewTagChoices();
  const [query, setQuery] = useState("");

  if (choices.length === 0) return null;

  const showSearch = choices.length > TAG_SEARCH_OVER;
  const shown = showSearch ? searchTags(choices, query) : choices;

  const toggleTag = (tagId: string) => {
    if (filterTagIds.includes(tagId)) {
      setFilterTagIds(filterTagIds.filter((id) => id !== tagId));
    } else {
      setFilterTagIds([...filterTagIds, tagId]);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {showSearch && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tags"
          aria-label="Search tags"
          className="w-full px-2.5 h-8 rounded-[var(--radius-6)] text-[12px] bg-[var(--color-raised-soft)] border border-[var(--color-border-control)] text-[var(--color-ink-1)] placeholder:text-[var(--color-ink-5)] focus:outline-none focus:border-[var(--color-accent-tint-border)]"
        />
      )}
      <div className="flex flex-wrap gap-1">
        {shown.map(({ tag, count }) => {
          const active = filterTagIds.includes(tag.id);
          return (
            <button
              key={tag.id}
              onClick={() => toggleTag(tag.id)}
              aria-pressed={active}
              title={`${count} note${count === 1 ? "" : "s"}`}
              className={`px-2 py-0.5 rounded-full text-label font-medium transition-all duration-[var(--duration-fast)] border ${
                active
                  ? "border-current"
                  : "border-transparent opacity-60 hover:opacity-100"
              }`}
              style={{
                backgroundColor: tag.color + (active ? "30" : "18"),
                color: tag.color,
              }}
            >
              {tag.name}
            </button>
          );
        })}
        {showSearch && shown.length === 0 && (
          <span className="px-1 text-label text-[var(--color-ink-5)]">No tags match</span>
        )}
        {filterTagIds.length > 0 && (
          <button
            onClick={() => setFilterTagIds([])}
            className="px-2 py-0.5 rounded-full text-label text-[var(--color-ink-5)] hover:text-[var(--color-ink-3)] transition-colors"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
