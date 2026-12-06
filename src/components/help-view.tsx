"use client";

import React from "react";
import { useRouter } from "next/navigation";
import {
  IconArrowLeft,
  IconChevronRight,
  IconHelpCircle,
  IconInfoCircle,
  IconArticle,
  IconSparkles,
  IconLayoutKanban,
} from "@tabler/icons-react";
import ToolboxIcon from "@/components/tools/toolbox-icon";
import { useShortcut } from "@/utils/shortcut-label";
import { KEYBOARD_SHORTCUTS } from "@/hooks/use-keyboard-shortcuts";

// Help (/help): a full page in the main area, like Settings, opened from the
// rail. It holds what left the rail (Tools, Roadmap) beside the help links,
// and the keyboard shortcuts. Back (or Escape) returns to your notes.
export default function HelpView({ onBack }: { onBack: () => void }) {
  const router = useRouter();
  const { keys } = useShortcut();

  const items: {
    id: string;
    label: string;
    hint?: string;
    icon: React.ReactNode;
    soon?: boolean;
    href?: string;
  }[] = [
    { id: "tools", label: "Tools", hint: "Free writing tools that run in your browser", icon: <ToolboxIcon size={17} />, href: "/tools" },
    { id: "roadmap", label: "Roadmap", hint: "What's built, what's next", icon: <IconLayoutKanban size={17} />, href: "/roadmap" },
    { id: "plans", label: "Plans & pricing", icon: <IconSparkles size={17} />, href: "/pricing" },
    { id: "blog", label: "Articles", icon: <IconArticle size={17} />, soon: true },
    { id: "how", label: "How it works", icon: <IconHelpCircle size={17} />, soon: true },
    { id: "about", label: "About", icon: <IconInfoCircle size={17} />, soon: true },
  ];

  return (
    <div className="flex-1 overflow-y-auto scrollbar-thin bg-[var(--color-canvas)]">
      <div className="max-w-[680px] px-5 lg:px-10 py-6 lg:py-8">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 mb-4 -ml-1 h-8 px-1 rounded-[var(--radius-7)] text-[13px] text-[var(--color-ink-4)] hover:text-[var(--color-ink-1)] transition-colors"
        >
          <IconArrowLeft size={16} /> Back to notes
        </button>
        <h1 className="mb-6 font-[family-name:var(--font-editor)] text-[32px] leading-[1.05] font-medium tracking-[-0.01em] text-[var(--color-ink)]">
          Help
        </h1>

        <nav aria-label="Help" className="flex flex-col gap-0.5 -mx-2.5">
          {items.map((it) => (
            <button
              key={it.id}
              onClick={it.href ? () => router.push(it.href!) : undefined}
              disabled={it.soon}
              className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-[var(--radius-8)] text-left transition-colors ${
                it.soon ? "opacity-50 cursor-default" : "hover:bg-[var(--color-raised-soft)]"
              }`}
            >
              <span className="text-[var(--color-ink-4)]">{it.icon}</span>
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="text-[14px] text-[var(--color-ink-1)]">{it.label}</span>
                {it.hint && <span className="text-meta text-[var(--color-ink-4)]">{it.hint}</span>}
              </span>
              {it.soon ? (
                <span className="text-label font-[family-name:var(--font-meta)] px-1.5 py-0.5 rounded-[var(--radius-5)] bg-[var(--color-raised-soft)] text-[var(--color-ink-4)]">soon</span>
              ) : (
                <IconChevronRight size={15} className="text-[var(--color-ink-5)]" />
              )}
            </button>
          ))}
        </nav>

        <h2 className="mt-10 mb-3 text-[13.5px] font-semibold text-[var(--color-ink-1)]">Keyboard shortcuts</h2>
        <ul className="flex flex-col gap-0.5 -mx-2.5">
          {KEYBOARD_SHORTCUTS.map((s, i) => (
            <li key={i} className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-[var(--radius-8)] hover:bg-[var(--color-raised-soft)]">
              <span className="text-[13px] text-[var(--color-ink-2)]">{s.description}</span>
              <span className="flex items-center gap-1 shrink-0">
                {keys(...s.keys).map((k, j) => (
                  <kbd key={j} className="min-w-[20px] text-center text-label font-[family-name:var(--font-meta)] px-1.5 py-0.5 rounded-[var(--radius-5)] border border-[var(--color-border-control)] bg-[var(--color-raised)] text-[var(--color-ink-3)]">
                    {k}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
