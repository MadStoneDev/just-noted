"use client";

// The link popover: while the caret is inside a link, a small bar above it
// shows the shortened URL (click: opens it in a new tab), Edit (URL and text),
// Copy and Unlink. It follows the caret: it goes when the caret leaves the
// link, on Esc, or on a click outside. The link logic is shared with the
// app's popover (packages/editor-web/src/link-at-caret.ts).

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useEscapeLayer } from "@/utils/escape-stack";
import { createPortal } from "react-dom";
import type { Editor } from "@milkdown/core";
import { editorViewCtx } from "@milkdown/core";
import type { EditorView } from "@milkdown/prose/view";
import {
  linkAtSelection,
  openableUrl,
  shortenUrl,
  unlinkTr,
  updateLinkTr,
  type LinkRange,
} from "@justnoted/editor-web/link-at-caret";
import { IconPencil, IconExternalLink, IconCheck, IconX, IconCopy, IconUnlink } from "@tabler/icons-react";

interface LinkPopoverProps {
  getEditor: () => Editor | undefined;
  containerRef: React.RefObject<HTMLElement | null>;
  /** Called before an edit is applied (it is user input; see MilkdownEditor.onUserInput). */
  onBeforeEdit?: () => void;
}

const GAP = 6;

export default function LinkPopover({ getEditor, containerRef, onBeforeEdit }: LinkPopoverProps) {
  const [link, setLink] = useState<LinkRange | null>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [editHref, setEditHref] = useState("");
  const [editText, setEditText] = useState("");
  const [copied, setCopied] = useState(false);
  /** The link the user closed (Esc / outside click): stays closed until the caret leaves it. */
  const dismissed = useRef<string | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const hrefInput = useRef<HTMLInputElement>(null);
  const editingRef = useRef(false);
  editingRef.current = editing;

  const getView = useCallback((): EditorView | null => {
    const editor = getEditor();
    if (!editor) return null;
    try {
      return editor.action((ctx) => ctx.get(editorViewCtx));
    } catch {
      return null;
    }
  }, [getEditor]);

  const close = useCallback(() => {
    setLink((l) => {
      if (l) dismissed.current = `${l.from}:${l.href}`;
      return null;
    });
    setEditing(false);
  }, []);
  useEscapeLayer(!!link, () => (editingRef.current ? setEditing(false) : close()));

  // Follow the caret.
  const update = useCallback(() => {
    if (editingRef.current) return;
    const view = getView();
    const container = containerRef.current;
    if (!view || !container) return;
    const sel = window.getSelection();
    if (sel?.anchorNode && !container.contains(sel.anchorNode)) return;
    const found = view.hasFocus() ? linkAtSelection(view.state) : null;
    const key = found ? `${found.from}:${found.href}` : null;
    if (key !== dismissed.current) dismissed.current = null;
    if (!found || key === dismissed.current) {
      setLink(null);
      return;
    }
    try {
      const a = view.coordsAtPos(found.from, 1);
      const b = view.coordsAtPos(found.to, -1);
      const top = Math.min(a.top, b.top);
      const left = Math.max(8, Math.min(a.left, window.innerWidth - 8));
      // Above the line; below it when there's no room above.
      setPos(top > 56 ? { left, bottom: window.innerHeight - top + GAP } : { left, top: Math.max(a.bottom, b.bottom) + GAP });
    } catch {
      return;
    }
    setLink(found);
    setCopied(false);
  }, [getView, containerRef]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    document.addEventListener("selectionchange", update);
    container.addEventListener("keyup", update);
    container.addEventListener("input", update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t)) return;
      if (!container.contains(t)) close();
    };
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("selectionchange", update);
      container.removeEventListener("keyup", update);
      container.removeEventListener("input", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [containerRef, update, close]);

  useEffect(() => {
    if (editing) {
      hrefInput.current?.focus();
      hrefInput.current?.select();
    }
  }, [editing]);

  const startEdit = () => {
    if (!link) return;
    setEditHref(link.href);
    setEditText(link.text);
    setEditing(true);
  };

  const save = () => {
    const view = getView();
    if (!view || !link) return;
    const tr = updateLinkTr(view.state, link, editHref, editText);
    if (!tr) return;
    onBeforeEdit?.();
    view.dispatch(tr);
    setEditing(false);
    view.focus();
    update();
  };

  const unlink = () => {
    const view = getView();
    if (!view || !link) return;
    const tr = unlinkTr(view.state, link);
    if (!tr) return;
    onBeforeEdit?.();
    view.dispatch(tr);
    setLink(null);
    view.focus();
  };

  const copy = () => {
    if (!link) return;
    void navigator.clipboard?.writeText(link.href).then(() => setCopied(true)).catch(() => {});
  };

  if (!link || !pos) return null;
  const url = openableUrl(link.href);
  const btn =
    "p-1.5 text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] hover:bg-[var(--color-hover)] rounded-[var(--radius-sm)] transition-colors";

  return createPortal(
    <div
      ref={popRef}
      data-link-popover
      role="dialog"
      aria-label="Link"
      // Keep the editor's caret where it is while using the bar.
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest("input")) e.preventDefault();
      }}
      className="fixed z-[var(--z-popover)] animate-fade-in"
      style={{ left: pos.left, top: pos.top, bottom: pos.bottom }}
    >
      <div className="bg-[var(--color-bg-elevated)] border border-[var(--color-border-primary)] rounded-[var(--radius-lg)] shadow-lg overflow-hidden">
        {editing ? (
          <form
            className="flex flex-col gap-1.5 p-2 w-64"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <input
              ref={hrefInput}
              type="url"
              value={editHref}
              onChange={(e) => setEditHref(e.target.value)}
              aria-label="Link URL"
              placeholder="https://"
              className="h-7 px-2 text-xs bg-[var(--color-bg-primary)] border border-[var(--color-border-primary)] rounded-[var(--radius-sm)] text-[var(--color-text-primary)] focus:border-[var(--color-border-focus)] focus:outline-none"
            />
            <input
              type="text"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              aria-label="Link text"
              placeholder="Text"
              className="h-7 px-2 text-xs bg-[var(--color-bg-primary)] border border-[var(--color-border-primary)] rounded-[var(--radius-sm)] text-[var(--color-text-primary)] focus:border-[var(--color-border-focus)] focus:outline-none"
            />
            <div className="flex justify-end gap-1">
              <button type="button" onClick={() => setEditing(false)} className={btn} title="Cancel" aria-label="Cancel">
                <IconX size={14} />
              </button>
              <button type="submit" disabled={!editHref.trim()} className={`${btn} text-[var(--color-success)] disabled:opacity-40`} title="Save" aria-label="Save link">
                <IconCheck size={14} />
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-0.5 p-1">
            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 px-2 py-1 text-meta text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] max-w-[240px] transition-colors"
                title={link.href}
              >
                <IconExternalLink size={12} className="shrink-0" />
                <span className="truncate">{shortenUrl(link.href)}</span>
              </a>
            ) : (
              <span className="px-2 py-1 text-meta text-[var(--color-text-tertiary)] truncate max-w-[240px]" title={link.href}>
                {shortenUrl(link.href) || "(no URL)"}
              </span>
            )}
            <button onClick={startEdit} className={btn} title="Edit link" aria-label="Edit link">
              <IconPencil size={12} />
            </button>
            <button onClick={copy} className={btn} title={copied ? "Copied" : "Copy link"} aria-label={copied ? "Copied" : "Copy link"}>
              {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
            </button>
            <button onClick={unlink} className={`${btn} hover:text-[var(--color-danger)]`} title="Remove link" aria-label="Remove link">
              <IconUnlink size={12} />
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
