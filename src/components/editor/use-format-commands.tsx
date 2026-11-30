"use client";

// The commands and active-state logic live in packages/editor-web
// (format-commands.ts), shared with the app's native formatting bar. This hook
// binds them to React and the document selection.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@milkdown/core";
import { editorViewCtx } from "@milkdown/core";
import {
  computeActive,
  createFormatActions,
  EMPTY_ACTIVE,
  type ActiveState,
  type FormatActions,
} from "@justnoted/editor-web/format-commands";

export { computeActive, EMPTY_ACTIVE, type ActiveState, type FormatActions };

/**
 * Shared formatting command + active-state logic for the editor toolbars.
 * `active` reflects the current selection/cursor and updates on selectionchange,
 * so it works for an always-visible (docked) bar, not just an on-selection one.
 */
export function useFormatCommands(
  getEditor: () => Editor | undefined,
  containerRef: React.RefObject<HTMLElement | null>,
  /**
   * Called before every command is applied: a toolbar click is user input, so
   * the caller ends its load window (see MilkdownEditor.onUserInput). Without
   * it, a change made in the first second after mount was taken for the load
   * re-serialisation and never saved.
   */
  onBeforeEdit?: () => void,
): { active: ActiveState; actions: FormatActions } {
  const [active, setActive] = useState<ActiveState>(EMPTY_ACTIVE);
  const onBeforeEditRef = useRef(onBeforeEdit);
  onBeforeEditRef.current = onBeforeEdit;
  const getEditorRef = useRef(getEditor);
  getEditorRef.current = getEditor;

  const actions = useMemo(
    () =>
      createFormatActions(() => getEditorRef.current(), {
        onBeforeEdit: () => onBeforeEditRef.current?.(),
        askUrl: (label) => prompt(label),
      }),
    [],
  );

  // Keep `active` in sync with the caret/selection.
  useEffect(() => {
    const container = containerRef.current;
    const update = () => {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      if (container && anchor && !container.contains(anchor)) return;
      const editor = getEditor();
      if (!editor) return;
      try {
        editor.action((ctx) => setActive(computeActive(ctx.get(editorViewCtx).state)));
      } catch {}
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [getEditor, containerRef]);

  return { active, actions };
}
