"use client";

import React, { useEffect, useRef, useState } from "react";
import { useShortcut } from "@/utils/shortcut-label";
import { useEscapeLayer } from "@/utils/escape-stack";
import { createPortal } from "react-dom";
import type { Editor } from "@milkdown/core";
import {
  IconBold,
  IconItalic,
  IconStrikethrough,
  IconCode,
  IconPilcrow,
  IconH1,
  IconH2,
  IconH3,
  IconList,
  IconListNumbers,
  IconCheckbox,
  IconIndentIncrease,
  IconIndentDecrease,
  IconQuote,
  IconMinus,
  IconCodeDots,
  IconTable,
  IconPhoto,
  IconLink,
  IconHighlight,
  IconX,
} from "@tabler/icons-react";
import { useFormatCommands } from "./use-format-commands";
import { HIGHLIGHT_COLORS } from "./highlight-plugin";

interface DockedToolbarProps {
  getEditor: () => Editor | undefined;
  containerRef: React.RefObject<HTMLElement | null>;
  /** Called before each command is applied (it is user input; see useFormatCommands). */
  onBeforeEdit?: () => void;
}

/**
 * Persistent formatting bar docked to the bottom of the editor (desktop + mobile).
 * Reachable with no selection, and reflects the caret's current formatting.
 */
export default function DockedToolbar({ getEditor, containerRef, onBeforeEdit }: DockedToolbarProps) {
  const { sc } = useShortcut();
  const { active, actions } = useFormatCommands(getEditor, containerRef, onBeforeEdit);
  // The swatch popover is rendered in a portal (the toolbar's own overflow-x
  // scroll container would otherwise clip it), positioned above the button.
  const [hlPos, setHlPos] = useState<{ left: number; bottom: number } | null>(null);
  useEscapeLayer(hlPos !== null, () => setHlPos(null));
  const hlBtnRef = useRef<HTMLButtonElement>(null);
  const hlPopRef = useRef<HTMLDivElement>(null);

  const openHighlight = () => {
    const r = hlBtnRef.current?.getBoundingClientRect();
    if (!r) return;
    setHlPos({ left: r.left + r.width / 2, bottom: window.innerHeight - r.top + 8 });
  };

  // Close the swatch popover on outside click, scroll or resize.
  useEffect(() => {
    if (!hlPos) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (hlBtnRef.current?.contains(t) || hlPopRef.current?.contains(t)) return;
      setHlPos(null);
    };
    const close = () => setHlPos(null);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [hlPos]);

  const base =
    "flex items-center justify-center size-9 shrink-0 rounded-[var(--radius-sm)] transition-colors cursor-pointer [&_svg]:size-[18px] md:[&_svg]:size-4 md:size-8";
  const idle = "text-[var(--color-text-secondary)] hover:bg-[var(--color-hover)] hover:text-[var(--color-text-primary)]";
  const on = "bg-[var(--color-accent-subtle)] text-[var(--color-accent)]";
  const cls = (isOn: boolean) => `${base} ${isOn ? on : idle}`;
  // Greyed out when it can't act here (indent on a list's first item, either outside a list).
  const off = "disabled:opacity-35 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-[var(--color-text-secondary)]";
  const sep = "w-px self-center h-5 bg-[var(--color-border-secondary)] mx-0.5 shrink-0";

  return (
    <>
    <div
      className="sticky bottom-0 z-20 shrink-0 border-t border-[var(--color-border-secondary)] bg-[var(--color-bg-secondary)]"
      // Keep the editor selection when tapping a button.
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="flex flex-nowrap items-center md:justify-center gap-px px-1.5 py-1 overflow-x-auto scrollbar-thin">
        <button className={cls(active.strong)} onClick={actions.bold} title={`Bold (${sc("Mod", "B")})`} aria-label="Bold" aria-pressed={active.strong}>
          <IconBold />
        </button>
        <button className={cls(active.emphasis)} onClick={actions.italic} title={`Italic (${sc("Mod", "I")})`} aria-label="Italic" aria-pressed={active.emphasis}>
          <IconItalic />
        </button>
        <button className={cls(active.strike)} onClick={actions.strike} title="Strikethrough" aria-label="Strikethrough" aria-pressed={active.strike}>
          <IconStrikethrough />
        </button>
        <button className={cls(active.code)} onClick={actions.code} title="Inline code" aria-label="Inline code" aria-pressed={active.code}>
          <IconCode />
        </button>
        <button className={cls(active.link)} onClick={actions.toggleLink} title="Toggle link" aria-label="Toggle link" aria-pressed={active.link}>
          <IconLink />
        </button>

        <button
          ref={hlBtnRef}
          className={cls(!!active.highlight)}
          onClick={() => (hlPos ? setHlPos(null) : openHighlight())}
          title="Highlight"
          aria-label="Highlight"
          aria-haspopup="true"
          aria-expanded={!!hlPos}
          aria-pressed={!!active.highlight}
        >
          <IconHighlight />
        </button>

        <div className={sep} />

        <button className={cls(active.paragraph)} onClick={actions.paragraph} title="Paragraph / body text" aria-label="Paragraph" aria-pressed={active.paragraph}>
          <IconPilcrow />
        </button>
        <button className={cls(active.heading === 1)} onClick={() => actions.heading(1)} title="Heading 1" aria-label="Heading 1" aria-pressed={active.heading === 1}>
          <IconH1 />
        </button>
        <button className={cls(active.heading === 2)} onClick={() => actions.heading(2)} title="Heading 2" aria-label="Heading 2" aria-pressed={active.heading === 2}>
          <IconH2 />
        </button>
        <button className={cls(active.heading === 3)} onClick={() => actions.heading(3)} title="Heading 3" aria-label="Heading 3" aria-pressed={active.heading === 3}>
          <IconH3 />
        </button>

        <div className={sep} />

        <button className={cls(active.bulletList && !active.task)} onClick={() => actions.list("bullet")} title="Bullet list" aria-label="Bullet list" aria-pressed={active.bulletList && !active.task}>
          <IconList />
        </button>
        <button className={cls(active.orderedList)} onClick={() => actions.list("ordered")} title="Numbered list" aria-label="Numbered list" aria-pressed={active.orderedList}>
          <IconListNumbers />
        </button>
        <button className={cls(active.task)} onClick={() => actions.list("task")} title="Task list" aria-label="Task list" aria-pressed={active.task}>
          <IconCheckbox />
        </button>
        <button className={`${cls(false)} ${off}`} onClick={actions.outdent} disabled={!active.canOutdent} title="Outdent" aria-label="Outdent">
          <IconIndentDecrease />
        </button>
        <button className={`${cls(false)} ${off}`} onClick={actions.indent} disabled={!active.canIndent} title="Indent" aria-label="Indent">
          <IconIndentIncrease />
        </button>

        <div className={sep} />

        <button className={cls(active.blockquote)} onClick={actions.blockquote} title="Blockquote" aria-label="Blockquote" aria-pressed={active.blockquote}>
          <IconQuote />
        </button>
        <button className={cls(active.codeBlock)} onClick={actions.codeBlock} title="Code block" aria-label="Code block" aria-pressed={active.codeBlock}>
          <IconCodeDots />
        </button>
        <button className={cls(false)} onClick={actions.table} title="Insert table" aria-label="Insert table">
          <IconTable />
        </button>
        <button className={cls(false)} onClick={actions.image} title="Insert image" aria-label="Insert image">
          <IconPhoto />
        </button>
        <button className={cls(false)} onClick={actions.hr} title="Horizontal rule" aria-label="Horizontal rule">
          <IconMinus />
        </button>
      </div>
    </div>

    {hlPos &&
      createPortal(
        <div
          ref={hlPopRef}
          role="menu"
          // preventDefault keeps the editor selection while picking a swatch.
          onMouseDown={(e) => e.preventDefault()}
          style={{ position: "fixed", left: hlPos.left, bottom: hlPos.bottom, transform: "translateX(-50%)" }}
          className="z-[var(--z-popover)] flex items-center gap-1 p-1.5 rounded-[var(--radius-md)] border border-[var(--color-border-secondary)] bg-[var(--color-bg-secondary)] shadow-lg"
        >
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => { actions.highlight(c); setHlPos(null); }}
              title={`Highlight ${c}`}
              aria-label={`Highlight ${c}`}
              className={`jn-hl-swatch jn-hl-${c} size-6 rounded-full transition-transform hover:scale-110 ${active.highlight === c ? "ring-2 ring-offset-1 ring-[var(--color-accent)] ring-offset-[var(--color-bg-secondary)]" : ""}`}
            />
          ))}
          <div className="w-px self-stretch bg-[var(--color-border-secondary)] mx-0.5" />
          <button
            onClick={() => { actions.clearHighlight(); setHlPos(null); }}
            title="Remove highlight"
            aria-label="Remove highlight"
            className="flex items-center justify-center size-6 rounded-full text-[var(--color-text-secondary)] hover:bg-[var(--color-hover)] hover:text-[var(--color-text-primary)]"
          >
            <IconX size={15} />
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
