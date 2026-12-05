"use client";

import React, {
  useRef,
  useEffect,
  useState,
  useCallback,
  useMemo,
  Suspense,
  lazy,
} from "react";
import { useNotesStore } from "@/stores/notes-store";
import { notePreview } from "@justnoted/core/note-preview";
import { SkeletonText } from "@/components/ds/skeleton";
import type { ContentFormat } from "@/types/combined-notes";

const MilkdownEditor = lazy(() => import("./editor/milkdown-editor"));
import type { EditorFlush } from "./editor/milkdown-editor";

interface Props {
  noteId?: string;
  value: string;
  contentFormat?: ContentFormat;
  onChange?: (value: string) => void;
  /** Each real input event in the editor (see MilkdownEditor.onUserInput). */
  onUserInput?: () => void;
  placeholder?: string;
  distractionFreeMode?: boolean;
  className?: string;
  isCollapsed?: boolean;
  readOnly?: boolean;
  /** Filled with a synchronous flush of any pending (debounced) change. */
  flushRef?: React.MutableRefObject<EditorFlush | null>;
  [key: string]: any;
}

function ContentPreview({
  content,
  contentFormat = "html",
  className,
}: {
  content: string;
  contentFormat?: ContentFormat;
  className?: string;
}) {
  const previewText = useMemo(() => {
    return notePreview(content, { format: contentFormat, maxLength: 200 });
  }, [content, contentFormat]);

  if (!previewText.trim()) {
    return (
      <div
        className={`p-4 text-[var(--color-text-tertiary)] italic text-sm ${className}`}
      >
        Empty note - click to expand
      </div>
    );
  }

  return (
    <div
      className={`p-4 text-[var(--color-text-secondary)] line-clamp-2 text-sm leading-relaxed ${className}`}
    >
      {previewText}
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="p-4">
      <SkeletonText lines={4} />
    </div>
  );
}

export default function LazyTextBlock({
  noteId,
  value,
  contentFormat = "html",
  onChange,
  onReady,
  onUserInput,
  placeholder = "Start typing...",
  distractionFreeMode = false,
  className = "",
  isCollapsed = false,
  toolbarContainer,
  readOnly = false,
  collab,
  flushRef,
}: Props) {
  const [localValue, setLocalValue] = useState(value);
  const [localFormat, setLocalFormat] = useState<ContentFormat>(contentFormat);
  const [hasBeenExpanded, setHasBeenExpanded] = useState(!isCollapsed);

  const changeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingValueRef = useRef<string | null>(null); // change held by the 100ms debounce
  const lastExternalValueRef = useRef(value);
  const isInternalChangeRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const readOnlyRef = useRef(readOnly);

  useEffect(() => {
    readOnlyRef.current = readOnly;
  }, [readOnly]);

  const isEditing = useNotesStore((state) =>
    noteId ? state.isEditing.has(noteId) : false,
  );

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!isCollapsed && !hasBeenExpanded) {
      setHasBeenExpanded(true);
    }
  }, [isCollapsed, hasBeenExpanded]);

  const handleChange = useCallback((newContent: string) => {
    if (readOnlyRef.current) return;
    isInternalChangeRef.current = true;

    setLocalValue(newContent);
    setLocalFormat("markdown");
    lastExternalValueRef.current = newContent;

    if (changeTimeoutRef.current) {
      clearTimeout(changeTimeoutRef.current);
    }

    pendingValueRef.current = newContent;
    changeTimeoutRef.current = setTimeout(() => {
      changeTimeoutRef.current = null;
      pendingValueRef.current = null;
      onChangeRef.current?.(newContent);
      isInternalChangeRef.current = false;
    }, 100);
  }, []);

  // Synchronous flush for the parent (see MilkdownEditor's flushRef): pull any
  // change the editor's debounce still holds, then deliver our own pending
  // 100ms change now instead of letting an unmount drop it.
  const editorFlushRef = useRef<EditorFlush | null>(null);
  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = (opts) => {
      editorFlushRef.current?.(opts);
      if (changeTimeoutRef.current) {
        clearTimeout(changeTimeoutRef.current);
        changeTimeoutRef.current = null;
      }
      const pending = pendingValueRef.current;
      pendingValueRef.current = null;
      if (pending !== null) {
        onChangeRef.current?.(pending);
        isInternalChangeRef.current = false;
      }
    };
    return () => {
      flushRef.current = null;
    };
  }, [flushRef]);

  useEffect(() => {
    if (isEditing || isInternalChangeRef.current) return;

    if (value !== lastExternalValueRef.current) {
      setLocalValue(value);
      setLocalFormat(contentFormat);
      lastExternalValueRef.current = value;
    }
  }, [value, contentFormat, isEditing]);

  useEffect(() => {
    return () => {
      if (changeTimeoutRef.current) clearTimeout(changeTimeoutRef.current);
    };
  }, []);

  const editorContainerClass = useMemo(() => {
    // Distraction-free (the full-screen editor) must NOT be its own scroll
    // container: the page scroll area already scrolls, and an inner scroll box
    // would trap the docked toolbar's `sticky bottom-0` at the box bottom
    // instead of letting it pin to the viewport bottom.
    if (distractionFreeMode) {
      return `relative h-full bg-transparent rounded-[var(--radius-lg)] ${className}`;
    }
    return `relative min-h-[300px] md:min-h-[400px] max-h-[500px] h-full bg-transparent rounded-[var(--radius-lg)] overflow-hidden overflow-y-auto ${className}`;
  }, [distractionFreeMode, className]);

  if (isCollapsed && !hasBeenExpanded) {
    return (
      <div className={`relative bg-transparent rounded-[var(--radius-lg)] overflow-hidden ${className}`}>
        <ContentPreview content={localValue} contentFormat={localFormat} />
      </div>
    );
  }

  return (
    <div
      className={editorContainerClass}
      style={{ display: isCollapsed ? "none" : "block" }}
    >
      <Suspense fallback={<EditorSkeleton />}>
        <MilkdownEditor
          content={localValue}
          contentFormat={localFormat}
          onChange={handleChange}
          onReady={onReady}
          onUserInput={onUserInput}
          placeholder={placeholder}
          toolbarContainer={toolbarContainer}
          readOnly={readOnly}
          collab={collab}
          flushRef={editorFlushRef}
        />
      </Suspense>
    </div>
  );
}
