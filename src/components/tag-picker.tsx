"use client";

import React, { useState, useRef, useEffect } from "react";
import { useEscapeLayer } from "@/utils/escape-stack";
import { AnchoredPopover, useAnchoredPopover } from "@/components/ds/layer";
import { useNotesStore } from "@/stores/notes-store";
import { TAG_COLORS } from "@/types/tag";
import {
  createTag,
  assignTagToNote,
  removeTagFromNote,
} from "@/app/actions/tagActions";
import { IconTag, IconPlus, IconCheck, IconX } from "@tabler/icons-react";

interface TagPickerProps {
  noteId: string;
  /** Override the assigned tag ids (e.g. shared notes, which aren't in the
   *  note store). Falls back to the store's noteTagMap for own notes. */
  assignedTagIds?: string[];
  /** Override the assign/remove writes (e.g. shared-note tag actions). When
   *  provided, the store + own-note tag actions are bypassed. */
  onAssign?: (tagId: string) => void;
  onRemove?: (tagId: string) => void;
}

export default function TagPicker({ noteId, assignedTagIds, onAssign, onRemove }: TagPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<(typeof TAG_COLORS)[number]>(
    TAG_COLORS[6],
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Portaled (it opens from note cards in the side panel, which clips and
  // layers its contents), anchored to the button.
  const popover = useAnchoredPopover(isOpen, "bottom-end");
  // Escape leaves "new tag" first, then closes the picker.
  useEscapeLayer(isOpen, () => {
    if (isCreating) {
      setIsCreating(false);
      setNewName("");
    } else {
      setIsOpen(false);
    }
  });

  const tags = useNotesStore((s) => s.tags);
  const noteTagMap = useNotesStore((s) => s.noteTagMap);
  const addTagToStore = useNotesStore((s) => s.addTag);
  const assignInStore = useNotesStore((s) => s.assignTagToNoteInStore);
  const removeInStore = useNotesStore((s) => s.removeTagFromNoteInStore);

  const assigned = assignedTagIds ?? (noteTagMap[noteId] || []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || popover.refs.floating.current?.contains(target)) return;
      setIsOpen(false);
      setIsCreating(false);
    };
    if (isOpen) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen, popover.refs.floating]);

  useEffect(() => {
    if (isCreating && inputRef.current) inputRef.current.focus();
  }, [isCreating]);

  const handleToggleTag = async (tagId: string) => {
    const isAssigned = assigned.includes(tagId);
    if (isAssigned) {
      if (onRemove) { onRemove(tagId); return; }
      removeInStore(noteId, tagId);
      await removeTagFromNote(noteId, tagId);
    } else {
      if (onAssign) { onAssign(tagId); return; }
      assignInStore(noteId, tagId);
      await assignTagToNote(noteId, tagId);
    }
  };

  const handleCreateTag = async () => {
    const name = newName.trim();
    if (!name) return;
    const result = await createTag({ name, color: newColor });
    if (result.success && result.tag) {
      addTagToStore(result.tag);
      if (onAssign) {
        onAssign(result.tag.id);
      } else {
        assignInStore(noteId, result.tag.id);
        await assignTagToNote(noteId, result.tag.id);
      }
      setNewName("");
      setIsCreating(false);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        ref={popover.refs.setReference}
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        className="group flex items-center gap-1.5 px-2 py-1.5 rounded-[var(--radius-md)] hover:bg-[var(--color-hover)] transition-colors duration-[var(--duration-fast)] text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)]"
        title="Tags"
      >
        <IconTag size={16} />
        {assigned.length > 0 && (
          <span className="text-label font-medium">{assigned.length}</span>
        )}
      </button>

      <AnchoredPopover
        open={isOpen}
        anchor={popover}
        data-testid="tag-picker-menu"
        className="w-56 bg-[var(--color-bg-elevated)] border border-[var(--color-border-secondary)] rounded-[var(--radius-lg)] shadow-[var(--shadow-lg)] overflow-hidden"
      >
          <div className="p-2 max-h-60 overflow-y-auto">
            {tags.length === 0 && !isCreating && (
              <p className="text-xs text-[var(--color-text-tertiary)] px-2 py-3 text-center">
                No tags yet
              </p>
            )}

            {tags.map((tag) => {
              const isAssigned = assigned.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  onClick={() => handleToggleTag(tag.id)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[var(--radius-md)] hover:bg-[var(--color-hover)] transition-colors text-left text-xs"
                >
                  <span
                    className="w-3 h-3 rounded-full flex-shrink-0"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span className="flex-1 text-[var(--color-text-secondary)] truncate">
                    {tag.name}
                  </span>
                  {isAssigned && (
                    <IconCheck size={14} className="text-[var(--color-accent)] flex-shrink-0" />
                  )}
                </button>
              );
            })}
          </div>

          {isCreating ? (
            <div className="border-t border-[var(--color-border-secondary)] p-2">
              <div className="flex items-center gap-1.5 mb-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateTag();
                  }}
                  placeholder="Tag name"
                  maxLength={50}
                  className="flex-1 min-w-0 text-xs px-2 py-1 rounded-[var(--radius-sm)] bg-[var(--color-bg-tertiary)] text-[var(--color-text-primary)] border border-[var(--color-border-secondary)] outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
                />
                <button
                  onClick={handleCreateTag}
                  className="p-1 rounded-[var(--radius-sm)] text-[var(--color-accent)] hover:bg-[var(--color-hover)]"
                >
                  <IconCheck size={14} />
                </button>
                <button
                  onClick={() => {
                    setIsCreating(false);
                    setNewName("");
                  }}
                  className="p-1 rounded-[var(--radius-sm)] text-[var(--color-text-tertiary)] hover:bg-[var(--color-hover)]"
                >
                  <IconX size={14} />
                </button>
              </div>
              <div className="flex gap-1 flex-wrap">
                {TAG_COLORS.map((color) => (
                  <button
                    key={color}
                    onClick={() => setNewColor(color)}
                    className="w-5 h-5 rounded-full border-2 transition-all"
                    style={{
                      backgroundColor: color,
                      borderColor: newColor === color ? "var(--color-text-primary)" : "transparent",
                    }}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="border-t border-[var(--color-border-secondary)] p-1.5">
              <button
                onClick={() => setIsCreating(true)}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-[var(--radius-md)] hover:bg-[var(--color-hover)] transition-colors text-xs text-[var(--color-text-tertiary)]"
              >
                <IconPlus size={14} />
                Create new tag
              </button>
            </div>
          )}
      </AnchoredPopover>
    </div>
  );
}
