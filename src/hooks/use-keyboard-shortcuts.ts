// src/hooks/use-keyboard-shortcuts.ts
"use client";

import { useEffect, useCallback, useRef } from "react";
import { useNotesStore } from "@/stores/notes-store";
import { decideNoteSwitch, readNoteSwitchContext } from "@/utils/note-switch-focus";

interface KeyboardShortcutsOptions {
  onNewNote?: () => void;
  onSave?: () => void;
  onToggleSplitView?: () => void;
  onSearch?: () => void;
  // Escape with no popover, modal or drawer open (those take it first, through
  // utils/escape-stack): steps back out of a view such as Settings or Trash.
  // Escape never collapses the sidebar.
  onEscape?: () => boolean;
}

export function useKeyboardShortcuts({
  onNewNote,
  onSave,
  onToggleSplitView,
  onSearch,
  onEscape,
}: KeyboardShortcutsOptions) {
  const { toggleSidebar, toggleToc } = useNotesStore();
  // Ref so the global listener needn't re-register when onEscape's closure
  // changes each render (it captures the shell's current view state).
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      // Escape: open layers (popovers, modals, drawers) are closed by
      // utils/escape-stack before this listener runs. An Escape something else
      // already handled (the slash menu, the editor) is left alone.
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        onEscapeRef.current?.();
        return;
      }

      // Ctrl/Cmd + Alt + key — note switching (E1). The target note's editor
      // takes focus with the caret at the end so typing works at once; see
      // utils/note-switch-focus for when the shortcut stands aside.
      const isDigit = /^\d$/.test(e.key);
      const isArrow = e.key === "ArrowUp" || e.key === "ArrowDown";
      if (isCtrlOrCmd && e.altKey && !e.shiftKey && (isDigit || isArrow)) {
        const decision = decideNoteSwitch(readNoteSwitchContext());
        if (!decision.handle) return; // a modal owns the keyboard
        e.preventDefault();

        const { getFilteredNotes, activeNoteId, setActiveNoteId, requestEditorFocus } =
          useNotesStore.getState();
        const visibleNotes = getFilteredNotes();

        let targetId: string | undefined;
        if (isDigit) {
          // Ctrl/Cmd + Alt + 1-9,0 — jump to note by position (0 = 10th)
          const digit = parseInt(e.key, 10);
          targetId = visibleNotes[digit === 0 ? 9 : digit - 1]?.id;
        } else {
          // Ctrl/Cmd + Alt + Up/Down — prev/next note (clamped at the ends)
          const currentIndex = visibleNotes.findIndex((n) => n.id === activeNoteId);
          if (currentIndex === -1) return;
          const nextIndex = e.key === "ArrowUp"
            ? Math.max(0, currentIndex - 1)
            : Math.min(visibleNotes.length - 1, currentIndex + 1);
          targetId = visibleNotes[nextIndex].id;
        }
        if (!targetId) return;

        if (targetId !== activeNoteId) setActiveNoteId(targetId);
        // Also when the target is already open (clamped at an end): the user
        // asked to be in that note, so pull focus in from e.g. the sidebar.
        if (decision.focusEditor) requestEditorFocus(targetId);
        return;
      }

      // Ctrl/Cmd + key shortcuts (work even when typing)
      if (isCtrlOrCmd) {
        // Ctrl/Cmd + S - Save
        if (!e.shiftKey && (e.key === "s" || e.key === "S")) {
          e.preventDefault();
          onSave?.();
          return;
        }

        // Ctrl/Cmd + Shift + T - Toggle Table of Contents
        if (e.shiftKey && (e.key === "t" || e.key === "T")) {
          e.preventDefault();
          toggleToc();
          return;
        }

        // Ctrl/Cmd + Shift + S - Toggle Split View
        if (e.shiftKey && (e.key === "s" || e.key === "S")) {
          e.preventDefault();
          onToggleSplitView?.();
          return;
        }

        // Ctrl/Cmd + J - New note
        if (e.key === "j" || e.key === "J") {
          e.preventDefault();
          onNewNote?.();
          return;
        }

        // Ctrl/Cmd + K - Global search
        if (e.key === "k" || e.key === "K") {
          e.preventDefault();
          onSearch?.();
          return;
        }

        // Ctrl/Cmd + Shift + F - Search all notes (companion to Ctrl+F's
        // in-note browser find)
        if (e.shiftKey && (e.key === "f" || e.key === "F")) {
          e.preventDefault();
          onSearch?.();
          return;
        }

        // Ctrl/Cmd + \ - Toggle sidebar
        if (e.key === "\\") {
          e.preventDefault();
          toggleSidebar();
          return;
        }
      }
    },
    [onNewNote, onSave, onToggleSplitView, onSearch, toggleSidebar, toggleToc]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);
}

// Export a list of shortcuts for help display. "Mod" is ⌘ on Mac and Ctrl
// elsewhere; render with utils/shortcut-label.
export const KEYBOARD_SHORTCUTS = [
  { keys: ["Mod", "J"], description: "Create new note" },
  { keys: ["Mod", "S"], description: "Save current note" },
  { keys: ["Mod", "K"], description: "Search all notes" },
  { keys: ["Mod", "Shift", "F"], description: "Search all notes" },
  { keys: ["Mod", "Shift", "M"], description: "Note command menu" },
  { keys: ["Mod", "\\"], description: "Toggle sidebar" },
  { keys: ["Mod", "Shift", "T"], description: "Table of Contents" },
  { keys: ["Mod", "Shift", "S"], description: "Split view" },
  { keys: ["Mod", "Alt", "1-9, 0"], description: "Jump to note 1-10" },
  { keys: ["Mod", "Alt", "↑/↓"], description: "Previous/next note" },
  // Handled in the editor itself (packages/editor-web list keys).
  { keys: ["Mod", "Enter"], description: "Tick or untick the task at the cursor" },
  { keys: ["Esc"], description: "Close the open popover, modal or drawer" },
];
