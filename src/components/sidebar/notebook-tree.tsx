"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useNotesStore, useNotebooks } from "@/stores/notes-store";
import {
  buildNotebookTree,
  isPrivateNotebook,
  notebookDotColour,
  notesCountLabel,
  SHOW_PRIVATE_NOTEBOOKS_KEY,
  type Notebook,
} from "@justnoted/core";
import {
  IconChevronRight,
  IconChevronDown,
  IconNote,
  IconFileOff,
  IconPlus,
  IconDots,
  IconLock,
  IconLayoutGrid,
} from "@tabler/icons-react";

// Sidebar notebook tree (03-notebooks.md §3): the rail's Notebooks panel, and
// always shown on Level 1 (/notebooks) and Level 2 (/notebooks/:id). Clicking a
// notebook filters the notes list to it (and shows the list); "All notebooks"
// opens the cover grid in the main area. Its job is filing + fast switching: All/Loose
// above a hairline, chevrons only on parents with sections, counts that include
// sections, drag-to-file with auto-expand, persisted collapse. Rows match the
// app's Notebooks panel: hairline between notebooks, the name in bold, "N notes"
// under it. The tree itself (order, sections, private filter) is shared with the
// app: packages/core/src/notebook-tree.ts.

const EXPANDED_KEY = "jn_nb_expanded";

function dotColour(nb: Notebook): string {
  return notebookDotColour(nb) ?? "var(--color-accent-fill)";
}

export default function NotebookTree() {
  const router = useRouter();
  const pathname = usePathname();
  const notebooks = useNotebooks();
  const {
    notes,
    notebookCounts,
    looseNotesCount,
    activeNotebookId,
    setActiveNotebookId,
    optimisticUpdateNote,
    recalculateNotebookCounts,
  } = useNotesStore();

  const onNotebooksRoute = pathname === "/notebooks" || pathname.startsWith("/notebooks/");
  // The notebook open in the main area (Level 2), else the one the notes list
  // is filtered to.
  const selectedId = useMemo(() => {
    const m = pathname.match(/^\/notebooks\/([^/]+)$/);
    if (m) return decodeURIComponent(m[1]);
    if (onNotebooksRoute) return null;
    return activeNotebookId && activeNotebookId !== "loose" ? activeNotebookId : null;
  }, [pathname, onNotebooksRoute, activeNotebookId]);

  // Show or hide private notebooks; remembered on this device (default: shown).
  const [showPrivate, setShowPrivate] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(SHOW_PRIVATE_NOTEBOOKS_KEY) === "0") setShowPrivate(false);
    } catch {}
  }, []);
  const toggleShowPrivate = () => {
    setShowPrivate((prev) => {
      const next = !prev;
      try { localStorage.setItem(SHOW_PRIVATE_NOTEBOOKS_KEY, next ? "1" : "0"); } catch {}
      return next;
    });
  };
  const hasPrivate = useMemo(() => notebooks.some(isPrivateNotebook), [notebooks]);

  const tree = useMemo(
    () => buildNotebookTree(notebooks, notebookCounts, { showPrivate }),
    [notebooks, notebookCounts, showPrivate],
  );

  const totalNotesCount = useMemo(
    () => notes.filter((n) => n.source === "supabase" && !n.deletedAt).length,
    [notes],
  );

  // Persisted expand/collapse (collapsed by default).
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = localStorage.getItem(EXPANDED_KEY);
      if (raw) setExpanded(new Set(JSON.parse(raw) as string[]));
    } catch {}
  }, []);
  const persist = (next: Set<string>) => {
    try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next])); } catch {}
  };
  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      persist(next);
      return next;
    });
  };

  // The current section force-expands its parent so it's visible/selected.
  const selectedParentId = selectedId
    ? notebooks.find((n) => n.id === selectedId)?.parentId ?? null
    : null;
  const isExpanded = (id: string) => expanded.has(id) || id === selectedParentId;

  // Drag-to-file: tint the target and auto-expand a collapsed parent after 600ms.
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const autoExpandTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearAutoExpand = () => {
    if (autoExpandTimer.current) { clearTimeout(autoExpandTimer.current); autoExpandTimer.current = null; }
  };
  const isNoteDrag = (e: React.DragEvent) => e.dataTransfer.types.includes("application/x-jn-note");
  const onRowDragOver = (e: React.DragEvent, id: string, hasChildren: boolean) => {
    if (!isNoteDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverId !== id) {
      setDragOverId(id);
      clearAutoExpand();
      if (hasChildren && !isExpanded(id)) {
        autoExpandTimer.current = setTimeout(() => toggle(id), 600);
      }
    }
  };
  const onRowDrop = (e: React.DragEvent, id: string) => {
    clearAutoExpand();
    setDragOverId(null);
    const noteId = e.dataTransfer.getData("application/x-jn-note");
    if (!noteId) return;
    e.preventDefault();
    optimisticUpdateNote(noteId, { notebookId: id });
    recalculateNotebookCounts();
    import("@/app/actions/notebookActions").then(({ bulkAssignNotesToNotebook }) => {
      bulkAssignNotesToNotebook([noteId], id);
    });
  };
  useEffect(() => () => clearAutoExpand(), []);

  // Filter the notes list and show it. The editor stays put; only the
  // notebooks routes (grid / one notebook in the main area) are left for it.
  const openNotesView = (filter: string | null) => {
    setActiveNotebookId(filter);
    window.dispatchEvent(new Event("justnoted:show-notes"));
    if (onNotebooksRoute) router.push("/");
  };
  const openNotebook = (id: string, hasChildren: boolean) => {
    if (hasChildren && !expanded.has(id)) toggle(id); // name click also expands
    openNotesView(id);
  };

  const Row = ({ nb, count, hasChildren, isSection }: { nb: Notebook; count: number; hasChildren: boolean; isSection: boolean }) => {
    const selected = selectedId === nb.id;
    const priv = isPrivateNotebook(nb);

    return (
      <div
        data-testid="notebook-row"
        onDragOver={(e) => onRowDragOver(e, nb.id, hasChildren)}
        onDragLeave={() => setDragOverId((c) => (c === nb.id ? null : c))}
        onDrop={(e) => onRowDrop(e, nb.id)}
        className={`group/row flex items-center py-2 pr-1.5 border-b border-[var(--color-hairline-soft)] transition-colors ${
          isSection ? "pl-[28px]" : "pl-2.5"
        } ${
          dragOverId === nb.id
            ? "ring-1"
            : selected
              ? "bg-[var(--color-accent-tint)]"
              : "hover:bg-[var(--color-raised-soft)]"
        }`}
        style={dragOverId === nb.id ? { backgroundColor: dotColour(nb) + "24", boxShadow: `inset 0 0 0 1px ${dotColour(nb)}` } : undefined}
      >
        {/* Chevron (only when it has sections) or an aligning spacer */}
        {!isSection && hasChildren ? (
          <button
            onClick={(e) => { e.stopPropagation(); toggle(nb.id); }}
            aria-label={isExpanded(nb.id) ? "Collapse" : "Expand"}
            aria-expanded={isExpanded(nb.id)}
            className="w-3 flex-none self-stretch flex items-center text-[var(--color-ink-4)] hover:text-[var(--color-ink-2)]"
          >
            {isExpanded(nb.id) ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
          </button>
        ) : (
          <span className="w-3 flex-none" />
        )}

        <button
          onClick={() => openNotebook(nb.id, hasChildren)}
          className="flex-1 min-w-0 flex items-start gap-2.5 pl-1.5 text-left"
        >
          <span className="mt-[6px] w-[7px] h-[7px] rounded-[2px] flex-none" style={{ backgroundColor: dotColour(nb) }} />
          <span className="flex-1 min-w-0 flex flex-col">
            <span className="flex items-center gap-1.5 min-w-0">
              <span className="min-w-0 truncate text-[15px] font-semibold text-[var(--color-ink)]">{nb.name}</span>
              {priv && <IconLock size={12} aria-label="Private" className="flex-none text-[var(--color-ink-4)]" />}
            </span>
            <span className={`font-[family-name:var(--font-meta)] text-meta ${selected ? "text-[var(--color-accent-text)]" : "text-[var(--color-ink-5)]"}`}>
              {notesCountLabel(count)}
            </span>
          </span>
        </button>

        {/* Row actions (edit via the existing modal) */}
        <button
          onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent("justnoted:edit-notebook", { detail: nb.id })); }}
          aria-label="Notebook options"
          title="Edit notebook"
          className="ml-1 w-6 h-6 flex-none flex items-center justify-center rounded-[var(--radius-6)] text-[var(--color-ink-5)] opacity-0 group-hover/row:opacity-100 hover:bg-[var(--color-active)] hover:text-[var(--color-ink-1)] transition-all"
        >
          <IconDots size={14} />
        </button>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Header */}
      <div className="flex items-center gap-2 h-[52px] flex-none pl-4 pr-2 border-b border-[var(--color-hairline-soft)]">
        <h2 className="text-sm font-semibold text-[var(--color-ink-1)] tracking-tight">Notebooks</h2>
        <span className="font-[family-name:var(--font-meta)] text-label text-[var(--color-ink-4)]">
          {tree.length}
        </span>
        <span className="flex-1" />
        {/* The cover grid in the main area (Level 1). */}
        <button
          onClick={() => router.push("/notebooks")}
          aria-current={pathname === "/notebooks" ? "page" : undefined}
          className={`flex items-center gap-1.5 h-8 px-2 rounded-[var(--radius-7)] text-meta transition-colors ${
            pathname === "/notebooks"
              ? "bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
              : "text-[var(--color-ink-4)] hover:bg-[var(--color-raised-soft)] hover:text-[var(--color-ink-1)]"
          }`}
        >
          <IconLayoutGrid size={14} />
          All notebooks
        </button>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin p-2">
        {/* All notes / Loose notes (derived views) */}
        <button
          onClick={() => openNotesView(null)}
          className="w-full flex items-center h-9 pl-2.5 pr-1.5 rounded-[var(--radius-8)] hover:bg-[var(--color-raised-soft)] transition-colors"
        >
          <span className="w-3 flex-none" />
          <IconNote size={14} className="ml-1.5 flex-none text-[var(--color-ink-5)]" />
          <span className="flex-1 min-w-0 truncate pl-2 text-left text-[13.5px] text-[var(--color-ink-2)]">All notes</span>
          <span className="flex-none font-[family-name:var(--font-meta)] text-meta text-[var(--color-ink-5)]">{totalNotesCount}</span>
        </button>
        <button
          onClick={() => openNotesView("loose")}
          className="w-full flex items-center h-9 pl-2.5 pr-1.5 rounded-[var(--radius-8)] hover:bg-[var(--color-raised-soft)] transition-colors"
        >
          <span className="w-3 flex-none" />
          <IconFileOff size={14} className="ml-1.5 flex-none text-[var(--color-ink-6)]" />
          <span className="flex-1 min-w-0 truncate pl-2 text-left text-[13.5px] text-[var(--color-ink-2)]">Loose notes</span>
          <span className="flex-none font-[family-name:var(--font-meta)] text-meta text-[var(--color-ink-5)]">{looseNotesCount}</span>
        </button>

        {tree.length > 0 && <div className="h-px bg-[var(--color-hairline-soft)] my-2" />}

        {/* Top-level notebooks + their sections */}
        {tree.map(({ notebook: nb, count, sections }) => (
          <React.Fragment key={nb.id}>
            <Row nb={nb} count={count} hasChildren={sections.length > 0} isSection={false} />
            {sections.length > 0 && isExpanded(nb.id) &&
              sections.map((c) => <Row key={c.notebook.id} nb={c.notebook} count={c.count} hasChildren={false} isSection />)}
          </React.Fragment>
        ))}
      </div>

      {/* New notebook, and the show/hide private notebooks toggle (same as the app) */}
      <div className="flex-none flex gap-2 p-2 border-t border-[var(--color-hairline-soft)]">
        <button
          onClick={() => window.dispatchEvent(new Event("justnoted:new-notebook"))}
          className="flex-1 flex items-center justify-center gap-1.5 h-9 rounded-[var(--radius-8)] border border-dashed border-[var(--color-border-control)] text-[13px] text-[var(--color-ink-3)] hover:bg-[var(--color-accent-tint)] hover:text-[var(--color-accent-text)] hover:border-[var(--color-accent-text)] transition-colors"
        >
          <IconPlus size={15} /> New Notebook
        </button>
        <button
          onClick={toggleShowPrivate}
          aria-pressed={showPrivate}
          aria-label={showPrivate ? "Hide private notebooks" : "Show private notebooks"}
          title={showPrivate ? "Hide private notebooks" : "Show private notebooks"}
          className={`w-9 h-9 flex-none flex items-center justify-center rounded-[var(--radius-8)] border transition-colors ${
            showPrivate
              ? "border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
              : "border-[var(--color-border-control)] text-[var(--color-ink-4)] hover:bg-[var(--color-raised-soft)]"
          } ${hasPrivate ? "" : "opacity-60"}`}
        >
          <IconLock size={15} />
        </button>
      </div>
    </div>
  );
}
