"use client";

import React, { useState, useRef } from "react";
import { useDismissableLayer } from "@/utils/escape-stack";
import { useNotesStore } from "@/stores/notes-store";
import { bulkAssignNotesToNotebook } from "@/app/actions/notebookActions";
import NotebookMoveMenu from "@/components/notebook-move-menu";
import { ConfirmModal } from "@/components/ds/modal";
import { AnchoredPopover, useAnchoredPopover } from "@/components/ds/layer";
import {
  IconX,
  IconNotebook,
  IconLoader2,
  IconTrash,
} from "@tabler/icons-react";

interface BulkActionBarProps {
  selectedNoteIds: Set<string>;
  onClearSelection: () => void;
  onAssignComplete: () => void;
  onBulkDelete?: (noteIds: string[]) => void;
}

export default function BulkActionBar({
  selectedNoteIds,
  onClearSelection,
  onAssignComplete,
  onBulkDelete,
}: BulkActionBarProps) {
  const [showMoveMenu, setShowMoveMenu] = useState(false);
  const [isAssigning, setIsAssigning] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { notebooks, notes, optimisticUpdateNote, recalculateNotebookCounts } =
    useNotesStore();

  const count = selectedNoteIds.size;

  // Portaled above the Move button (the side panel clips and layers its
  // contents). menuRef wraps the button, so pressing Move toggles; the menu
  // itself is inside too.
  const popover = useAnchoredPopover(showMoveMenu, "top");
  useDismissableLayer({ open: showMoveMenu, onClose: () => setShowMoveMenu(false), inside: [menuRef, popover.refs.floating] });

  const handleAssign = async (notebookId: string | null) => {
    if (count === 0) return;
    setIsAssigning(true);
    setShowMoveMenu(false);

    const noteIds = Array.from(selectedNoteIds);
    // Snapshot prior notebook assignment per note so we can roll back on failure.
    const prevNotebookIds = new Map(
      noteIds.map((id) => [id, notes.find((n) => n.id === id)?.notebookId ?? null]),
    );
    noteIds.forEach((id) => optimisticUpdateNote(id, { notebookId }));

    const rollback = () => {
      noteIds.forEach((id) =>
        optimisticUpdateNote(id, { notebookId: prevNotebookIds.get(id) ?? null }),
      );
      recalculateNotebookCounts();
    };

    try {
      const result = await bulkAssignNotesToNotebook(noteIds, notebookId);
      if (result.success) {
        recalculateNotebookCounts();
        onAssignComplete();
        onClearSelection();
      } else {
        rollback();
      }
    } catch (error) {
      console.error("Bulk assign failed:", error);
      rollback();
    } finally {
      setIsAssigning(false);
    }
  };

  const handleDelete = async () => {
    if (count === 0 || !onBulkDelete) return;
    setIsDeleting(true);
    onBulkDelete(Array.from(selectedNoteIds));
    onClearSelection();
    setIsDeleting(false);
  };

  if (count === 0) return null;

  return (
    <div className="sticky bottom-0 left-0 right-0 px-3 py-2.5 bg-[var(--color-bg-tertiary)] border-t border-[var(--color-border-secondary)]">
      {/* Row 1 — selection count */}
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-[var(--color-text-primary)]">
          {count} selected
        </span>
        <button
          onClick={onClearSelection}
          className="flex items-center gap-1 text-label text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] transition-colors"
          title="Clear selection"
        >
          <IconX size={13} />
          Clear
        </button>
      </div>

      {/* Row 2 — actions, split full width so nothing gets clipped */}
      <div className="flex items-stretch gap-2">
        {/* Move */}
        <div ref={menuRef} className="relative flex-1">
          <button
            ref={popover.refs.setReference}
            onClick={() => setShowMoveMenu(!showMoveMenu)}
            disabled={isAssigning}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-[var(--color-bg-primary)] border border-[var(--color-border-primary)] rounded-[var(--radius-md)] text-[var(--color-text-secondary)] hover:bg-[var(--color-hover)] transition-colors disabled:opacity-50"
          >
            {isAssigning ? <IconLoader2 size={14} className="animate-spin" /> : <IconNotebook size={14} />}
            Move
          </button>

          <AnchoredPopover
            open={showMoveMenu}
            anchor={popover}
            data-testid="bulk-move-menu"
            className="min-w-[200px] bg-[var(--color-bg-elevated)] rounded-[var(--radius-md)] shadow-[var(--shadow-lg)] border border-[var(--color-border-primary)] max-h-60 overflow-y-auto"
          >
            <NotebookMoveMenu
              notebooks={notebooks}
              onMove={handleAssign}
            />
          </AnchoredPopover>
        </div>

        {/* Delete */}
        <button
          onClick={() => setShowDeleteConfirm(true)}
          disabled={isDeleting}
          className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-[var(--color-danger-subtle)] border border-transparent rounded-[var(--radius-md)] text-[var(--color-danger)] hover:bg-[var(--color-danger)] hover:text-white transition-colors disabled:opacity-50"
        >
          <IconTrash size={14} />
          Delete
        </button>
      </div>

      <ConfirmModal
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => {
          handleDelete();
          setShowDeleteConfirm(false);
        }}
        title="Delete notes"
        message={`Delete ${count} selected note${count !== 1 ? "s" : ""}? This can't be undone.`}
        confirmText="Delete"
        destructive
      />
    </div>
  );
}
