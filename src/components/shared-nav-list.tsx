"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getSharedWithMe,
  getSharedByMe,
  unsaveSharedNote,
  saveSharedNoteByLink,
  setSharedNotePinned,
  setSharedNoteHidden,
  reorderSharedNotes,
  addSharedNoteTag,
  removeSharedNoteTag,
  type SharedListItem,
} from "@/app/actions/sharing";
import { useToast } from "@/components/ui/toast";
import { Avatar } from "@/components/ui/avatar";
import { Dropdown, DropdownItem } from "@/components/ds/dropdown";
import { isSharedItemActive, sharedTabFor } from "@/utils/shared-active";
import { useNotesStore } from "@/stores/notes-store";
import TagPicker from "@/components/tag-picker";
import { NOTE_TITLE_EVENT, withNoteTitle, type NoteTitleDetail } from "@/utils/note-title-event";
import { useRetryAfterNavigation } from "@/hooks/use-retry-after-navigation";
import {
  IconLoader2,
  IconWorld,
  IconLock,
  IconEye,
  IconEyeOff,
  IconUser,
  IconShare,
  IconPlus,
  IconDots,
  IconPinnedFilled,
  IconChevronDown,
  IconCheck,
} from "@tabler/icons-react";

type SharedSort = "manual" | "edited" | "added" | "title" | "owner";

// Mirrors the main notes sidebar's sort vocabulary (Manual / Last edited / …),
// adapted for shared notes: "Last added" = when it entered your shared list,
// "By owner" replaces the notes sidebar's "Notebook".
const SHARED_SORT_LABELS: Record<SharedSort, string> = {
  manual: "Manual",
  edited: "Last edited",
  added: "Last added",
  title: "Title A–Z",
  owner: "By owner",
};

type Tab = "withme" | "byme" | "saved";

interface SharedNavListProps {
  onOpen: (shortcode: string) => void;
  /** Open an owned note in the owner's normal editor (by note id). */
  onOpenOwned?: (noteId: string) => void;
  /** Shortcode of the shared note currently open, for the active highlight. */
  activeShortcode?: string | null;
  /** Id of the owned note currently open (By me tab active highlight). */
  activeNoteId?: string | null;
}

function PermTag({ perm, asLink }: { perm?: string; asLink?: boolean }) {
  const canEdit = perm === "edit";
  // asLink makes clear this is what the LINK grants, not the viewer's own role —
  // an owned note shows "Owner", never "can view".
  const label = asLink ? (canEdit ? "link: edit" : "link: view") : canEdit ? "can edit" : "can view";
  return (
    <span
      className={`shrink-0 text-label font-[family-name:var(--font-meta)] px-1.5 py-0.5 rounded-[var(--radius-5)] ${
        canEdit
          ? "bg-[var(--color-accent-tint)] text-[var(--color-accent-text)] border border-[var(--color-accent-tint-border)]"
          : "border border-[var(--color-border-control)] text-[var(--color-ink-4)]"
      }`}
    >
      {label}
    </span>
  );
}

function OwnerTag() {
  return (
    <span className="shrink-0 text-label font-[family-name:var(--font-meta)] px-1.5 py-0.5 rounded-[var(--radius-5)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)] border border-[var(--color-accent-tint-border)]">
      Owner
    </span>
  );
}

function OwnerAvatar({ name, url }: { name?: string; url?: string | null }) {
  return <Avatar url={url} name={name} size={18} />;
}

/**
 * Sidebar "Shared" view (design surface 05): three tabs — With me · By me ·
 * Saved. Notes shared with you land here automatically. Below the list, a
 * "Paste a link" field adds notes shared from outside the app.
 */
export default function SharedNavList({ onOpen, onOpenOwned, activeShortcode, activeNoteId }: SharedNavListProps) {
  const [items, setItems] = useState<SharedListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("withme");
  const [linkInput, setLinkInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [sortBy, setSortBy] = useState<SharedSort>("edited");
  const [showHidden, setShowHidden] = useState(false);
  const [dragShortcode, setDragShortcode] = useState<string | null>(null);
  const [dragOverShortcode, setDragOverShortcode] = useState<string | null>(null);
  const [filterTagIds, setFilterTagIds] = useState<string[]>([]);
  const toast = useToast();

  // The recipient's own tag vocabulary (shared with the notes sidebar).
  const tags = useNotesStore((s) => s.tags);
  const tagById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  // Only the latest load may set state (a reload can overtake an earlier one).
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [withMe, byMe] = await Promise.all([getSharedWithMe(), getSharedByMe()]);
      if (seq !== loadSeq.current) return;
      setItems([...(withMe.success ? withMe.notes : []), ...(byMe.success ? byMe.notes : [])]);
    } catch {
      // Keep what's listed; the spinner must not stay up.
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  // A navigation while the list loads leaves its fetch unanswered: load again.
  useRetryAfterNavigation(loading, load);

  // A renamed note (here, or a collaborator's rename arriving live) shows its new title at once.
  useEffect(() => {
    const onTitle = (e: Event) => {
      const d = (e as CustomEvent<NoteTitleDetail>).detail;
      if (d) setItems((cur) => withNoteTitle(cur, d));
    };
    window.addEventListener(NOTE_TITLE_EVENT, onTitle);
    return () => window.removeEventListener(NOTE_TITLE_EVENT, onTitle);
  }, []);

  // Surface the sub-tab that contains the open note so its highlight is
  // visible: on first load (a restored shared note under "By me" or "Saved"),
  // and again whenever a different shared note is opened from outside the list
  // (a notification, a link). A note that isn't in the list yet (just shared
  // with you) triggers one reload. Manual tab changes in between are left alone.
  const autoTabKeyRef = useRef<string | null>(null);
  const reloadedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading) return;
    const key = activeShortcode ? `sc:${activeShortcode}` : `id:${activeNoteId ?? ""}`;
    if (autoTabKeyRef.current === key) return;
    // After the first load, only a newly opened shared note moves the tab;
    // switching own notes (or closing the shared one) leaves it where it is.
    if (autoTabKeyRef.current !== null && !activeShortcode) {
      autoTabKeyRef.current = key;
      return;
    }
    const active = items.find((i) => isSharedItemActive(i, activeShortcode, activeNoteId));
    if (!active && activeShortcode && reloadedForRef.current !== activeShortcode) {
      reloadedForRef.current = activeShortcode;
      load();
      return;
    }
    autoTabKeyRef.current = key;
    if (active) {
      setTab(sharedTabFor(active.source));
      if (active.hidden) setShowHidden(true);
      requestAnimationFrame(() =>
        document
          .querySelector(`[data-shared-shortcode="${CSS.escape(active.shortcode)}"]`)
          ?.scrollIntoView({ block: "nearest" }),
      );
    }
  }, [loading, items, activeShortcode, activeNoteId, load]);

  const byTab = useMemo(() => {
    const src = tab === "withme" ? "granted" : tab === "byme" ? "owned" : "saved";
    let arr = items.filter((i) => i.source === src);
    // Granted notes can be hidden by the recipient; keep them out unless the
    // "Show hidden" toggle is on. (Saved notes are removed, never hidden.)
    if (src === "granted" && !showHidden) arr = arr.filter((i) => !i.hidden);
    // Tag filter (recipient's own tags) — ANY-match, like the notes sidebar.
    if (filterTagIds.length > 0) {
      arr = arr.filter((i) => (i.tagIds || []).some((id) => filterTagIds.includes(id)));
    }
    const added = (x: SharedListItem) => (x.createdAt ? Date.parse(x.createdAt) : 0);
    const edited = (x: SharedListItem) => (x.updatedAt ? Date.parse(x.updatedAt) : 0);
    return [...arr].sort((a, b) => {
      // Pinned always first (recipient org — no-op on the owner's "By me" tab).
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      if (sortBy === "manual") {
        const oa = a.sortOrder ?? 0;
        const ob = b.sortOrder ?? 0;
        return oa - ob || added(b) - added(a);
      }
      if (sortBy === "title") return a.title.localeCompare(b.title);
      if (sortBy === "owner") {
        const cmp = (a.owner || "").localeCompare(b.owner || "");
        return cmp || edited(b) - edited(a);
      }
      if (sortBy === "added") return added(b) - added(a) || a.title.localeCompare(b.title);
      // "edited" (default)
      return edited(b) - edited(a) || a.title.localeCompare(b.title);
    });
  }, [items, tab, sortBy, showHidden, filterTagIds]);

  const withMeCount = items.filter((i) => i.source === "granted").length;
  const hiddenGrantedCount = items.filter((i) => i.source === "granted" && i.hidden).length;

  // Drag-reorder is only meaningful in "Manual" sort, and only for the
  // recipient-owned rows (granted / saved) — not the owner's "By me" list.
  const manualDrag = sortBy === "manual" && tab !== "byme";

  const handleReorderDrop = async (targetShortcode: string) => {
    const dragged = dragShortcode;
    setDragShortcode(null);
    setDragOverShortcode(null);
    if (!dragged || dragged === targetShortcode) return;
    const ordered = byTab.map((i) => i.shortcode);
    const from = ordered.indexOf(dragged);
    const to = ordered.indexOf(targetShortcode);
    if (from === -1 || to === -1) return;
    const next = [...ordered];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const source: "granted" | "saved" = tab === "withme" ? "granted" : "saved";
    const orderMap = new Map(next.map((sc, idx) => [sc, idx]));
    // Optimistic: set sortOrder by the new index for this source.
    setItems((prev) =>
      prev.map((i) =>
        i.source === source && orderMap.has(i.shortcode)
          ? { ...i, sortOrder: orderMap.get(i.shortcode)! }
          : i,
      ),
    );
    const res = await reorderSharedNotes(source, next);
    if (!res.success) load();
  };

  const handleRemove = async (shortcode: string) => {
    setItems((prev) => prev.filter((i) => !(i.source === "saved" && i.shortcode === shortcode)));
    await unsaveSharedNote(shortcode);
    load();
  };

  // Optimistically flip pin, then persist (reload to resync on failure).
  const handleTogglePin = async (n: SharedListItem) => {
    const source = n.source === "saved" ? "saved" : "granted";
    const next = !n.pinned;
    setItems((prev) =>
      prev.map((i) =>
        i.source === n.source && i.shortcode === n.shortcode ? { ...i, pinned: next } : i,
      ),
    );
    const res = await setSharedNotePinned(n.shortcode, source, next);
    if (!res.success) load();
  };

  // Hide/unhide a granted note (recipient's view only).
  const handleHide = async (shortcode: string, hidden: boolean) => {
    setItems((prev) =>
      prev.map((i) =>
        i.source === "granted" && i.shortcode === shortcode ? { ...i, hidden } : i,
      ),
    );
    const res = await setSharedNoteHidden(shortcode, hidden);
    if (!res.success) load();
  };

  // Apply/remove one of the recipient's own tags to a shared note (their view
  // only), optimistically.
  const handleAddTag = async (shortcode: string, tagId: string) => {
    const had = !!items.find((i) => i.shortcode === shortcode)?.tagIds?.includes(tagId);
    setItems((prev) =>
      prev.map((i) =>
        i.shortcode === shortcode
          ? { ...i, tagIds: Array.from(new Set([...(i.tagIds || []), tagId])) }
          : i,
      ),
    );
    const res = await addSharedNoteTag(shortcode, tagId);
    if (!res.success) load();
    // The Notes view lists only my tags (not ones used just on shared notes).
    else if (!had) useNotesStore.getState().addSharedTagUse(tagId);
  };

  const handleRemoveTag = async (shortcode: string, tagId: string) => {
    const had = !!items.find((i) => i.shortcode === shortcode)?.tagIds?.includes(tagId);
    setItems((prev) =>
      prev.map((i) =>
        i.shortcode === shortcode
          ? { ...i, tagIds: (i.tagIds || []).filter((id) => id !== tagId) }
          : i,
      ),
    );
    const res = await removeSharedNoteTag(shortcode, tagId);
    if (!res.success) load();
    else if (had) useNotesStore.getState().removeSharedTagUse(tagId);
  };

  const handleAddLink = async () => {
    const input = linkInput.trim();
    if (!input) return;
    setAdding(true);
    const res = await saveSharedNoteByLink(input);
    setAdding(false);
    if (res.success) {
      setLinkInput("");
      toast.showSuccess(res.title ? `Added “${res.title}”` : "Added to your shared notes");
      setTab("saved");
      load();
    } else {
      toast.showError(res.error || "Couldn't add that link");
    }
  };

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "withme", label: "With me", count: withMeCount },
    { key: "byme", label: "By me" },
    { key: "saved", label: "Saved" },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Tabs */}
      <div className="flex-none flex items-stretch gap-1 px-2 pt-2 border-b border-[var(--color-hairline-soft)]">
        {tabs.map((t) => {
          const on = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`relative px-2.5 pb-2 text-[13px] font-medium transition-colors ${
                on ? "text-[var(--color-ink-1)]" : "text-[var(--color-ink-5)] hover:text-[var(--color-ink-2)]"
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                {t.label}
                {t.count != null && t.count > 0 && (
                  <span className="text-meta font-[family-name:var(--font-meta)] text-[var(--color-accent-text)]">{t.count}</span>
                )}
              </span>
              {on && <span className="absolute left-1 right-1 -bottom-px h-0.5 rounded-full bg-[var(--color-accent-fill)]" />}
            </button>
          );
        })}
      </div>

      {/* Sort + tag filter + show-hidden toolbar */}
      <div className="flex-none flex items-center justify-between gap-2 px-2 py-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Dropdown
            placement="bottom-start"
            trigger={
              <button className="flex items-center gap-1 px-2 h-7 rounded-[var(--radius-6)] text-[12px] border border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)] transition-colors">
                {SHARED_SORT_LABELS[sortBy]}
                <IconChevronDown size={12} className="opacity-60" />
              </button>
            }
          >
            {(Object.keys(SHARED_SORT_LABELS) as SharedSort[]).map((v) => (
              <DropdownItem key={v} onClick={() => setSortBy(v)}>
                {SHARED_SORT_LABELS[v]}
              </DropdownItem>
            ))}
          </Dropdown>

          {tags.length > 0 && (
            <Dropdown
              placement="bottom-start"
              trigger={
                <button
                  className={`flex items-center gap-1 px-2 h-7 rounded-[var(--radius-6)] text-[12px] border transition-colors ${
                    filterTagIds.length > 0
                      ? "border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                      : "border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
                  }`}
                >
                  Tags{filterTagIds.length > 0 ? ` (${filterTagIds.length})` : ""}
                  <IconChevronDown size={12} className="opacity-60" />
                </button>
              }
            >
              {tags.map((t) => {
                const active = filterTagIds.includes(t.id);
                return (
                  <DropdownItem
                    key={t.id}
                    onClick={() =>
                      setFilterTagIds((prev) =>
                        active ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                      )
                    }
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: t.color }}
                    />
                    <span className="flex-1 truncate">{t.name}</span>
                    {active && <IconCheck size={14} className="shrink-0 text-[var(--color-accent-text)]" />}
                  </DropdownItem>
                );
              })}
            </Dropdown>
          )}
        </div>

        {tab === "withme" && (
          <button
            onClick={() => setShowHidden((s) => !s)}
            title={hiddenGrantedCount === 0 ? "Nothing hidden yet" : undefined}
            className={`flex items-center gap-1 px-2 h-7 rounded-[var(--radius-6)] text-[12px] border transition-colors ${
              showHidden
                ? "border-[var(--color-accent-tint-border)] bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                : "border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
            }`}
          >
            {showHidden ? <IconEye size={13} /> : <IconEyeOff size={13} />}
            {showHidden ? "Showing hidden" : hiddenGrantedCount > 0 ? `Show hidden (${hiddenGrantedCount})` : "Show hidden"}
          </button>
        )}
      </div>

      {/* List */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center text-[var(--color-ink-5)]">
          <IconLoader2 size={18} className="animate-spin" />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto scrollbar-thin p-1.5">
          {byTab.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 p-8 text-center">
              <IconShare size={22} className="text-[var(--color-ink-5)]" />
              <p className="text-[13px] text-[var(--color-ink-4)]">
                {tab === "withme" ? "Nothing shared with you yet" : tab === "byme" ? "You haven't shared anything" : "No saved links"}
              </p>
              <p className="text-meta text-[var(--color-ink-5)]">
                {tab === "saved" ? "Paste a link below to add one." : "Notes shared with you appear here automatically."}
              </p>
            </div>
          ) : (
            byTab.map((n) => {
              // Mirror the own-note list's active treatment: an owned note (By
              // me tab) matches the open note id; a granted/saved note matches
              // the open shared shortcode.
              const isActive = isSharedItemActive(n, activeShortcode, activeNoteId);
              return (
              <div
                key={n.source + n.shortcode}
                draggable={manualDrag}
                onDragStart={manualDrag ? () => setDragShortcode(n.shortcode) : undefined}
                onDragOver={
                  manualDrag
                    ? (e) => {
                        e.preventDefault();
                        if (dragShortcode && dragShortcode !== n.shortcode) setDragOverShortcode(n.shortcode);
                      }
                    : undefined
                }
                onDragLeave={
                  manualDrag ? () => setDragOverShortcode((s) => (s === n.shortcode ? null : s)) : undefined
                }
                onDrop={manualDrag ? (e) => { e.preventDefault(); handleReorderDrop(n.shortcode); } : undefined}
                onDragEnd={manualDrag ? () => { setDragShortcode(null); setDragOverShortcode(null); } : undefined}
                className={`group/sh relative ${manualDrag ? "cursor-grab active:cursor-grabbing" : ""} ${
                  dragOverShortcode === n.shortcode ? "border-t-2 border-[var(--color-accent-fill)]" : ""
                } ${dragShortcode === n.shortcode ? "opacity-40" : ""}`}
              >
                <button
                  data-shared-shortcode={n.shortcode}
                  data-active={isActive ? "true" : undefined}
                  aria-current={isActive ? "true" : undefined}
                  onClick={() => {
                    // An owned note opens in the owner's own editor — opening it
                    // via the shared-link path would check access as a recipient
                    // and (correctly) refuse (A3).
                    if (n.source === "owned" && n.noteId && onOpenOwned) onOpenOwned(n.noteId);
                    else onOpen(n.shortcode);
                  }}
                  className={`group/note relative w-full text-left px-2.5 py-3 md:px-2 md:py-2 rounded-[var(--radius-8)] border transition-colors duration-[var(--duration-fast)] ${
                    isActive
                      ? "bg-[var(--color-accent-tint)] border-[var(--color-accent-tint-border)]"
                      : "border-transparent hover:bg-[var(--color-raised-soft)]"
                  } ${n.hidden ? "opacity-50" : ""}`}
                >
                  <div className="flex items-start gap-1.5">
                    <span className="mt-[3px] flex-shrink-0">
                      {tab === "byme" ? (
                        n.isPublic ? <IconWorld size={13} className="text-[var(--color-info)]" /> : <IconLock size={13} className="text-[var(--color-ink-5)]" />
                      ) : (
                        <IconUser size={13} className="text-[var(--color-ink-5)]" />
                      )}
                    </span>
                    <div className={`flex-1 min-w-0 ${tab !== "byme" ? "pr-14" : ""}`}>
                      {/* Title wraps like the own-note cards instead of being
                          truncated and squeezed by an inline badge. */}
                      <h3 className="text-[16px] md:text-[13px] font-medium text-[var(--color-ink-1)] leading-snug whitespace-normal break-words">
                        {n.pinned && (
                          <IconPinnedFilled
                            size={12}
                            className="inline-block mr-1 align-[-1px] text-[var(--color-accent-text)]"
                          />
                        )}
                        {n.title}
                      </h3>
                      <div className="flex items-center flex-wrap gap-1.5 mt-1">
                        {tab === "byme" ? (
                          <>
                            <span className="text-meta text-[var(--color-ink-5)]">{n.isPublic ? "Public link" : `${n.readerCount} ${n.readerCount === 1 ? "person" : "people"}`}</span>
                            <span className="inline-flex items-center gap-0.5 text-meta text-[var(--color-ink-5)]">
                              <IconEye size={12} />
                              {n.viewCount}
                            </span>
                            <OwnerTag />
                            {n.isPublic && <PermTag perm={n.linkPermission} asLink />}
                          </>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 min-w-0">
                              <OwnerAvatar name={n.owner} url={n.ownerAvatar} />
                              <span className="truncate text-meta text-[var(--color-ink-5)]">{n.owner}</span>
                            </span>
                            <PermTag perm={n.linkPermission} />
                            {(n.tagIds || []).map((id) => {
                              const t = tagById.get(id);
                              if (!t) return null;
                              return (
                                <span
                                  key={id}
                                  className="px-1.5 py-px text-label rounded-full"
                                  style={{ backgroundColor: t.color + "20", color: t.color }}
                                >
                                  {t.name}
                                </span>
                              );
                            })}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
                {tab !== "byme" && (
                  <div className="absolute top-2 right-1 flex items-center gap-0.5 opacity-0 group-hover/sh:opacity-100 transition-opacity">
                    <TagPicker
                      noteId={n.shortcode}
                      assignedTagIds={n.tagIds || []}
                      onAssign={(id) => handleAddTag(n.shortcode, id)}
                      onRemove={(id) => handleRemoveTag(n.shortcode, id)}
                    />
                    <Dropdown
                      placement="bottom-end"
                      trigger={
                        <button
                          title="More"
                          className="p-1 rounded text-[var(--color-ink-5)] hover:text-[var(--color-ink-2)] hover:bg-[var(--color-raised-soft)] transition-colors"
                        >
                          <IconDots size={14} />
                        </button>
                      }
                    >
                      <DropdownItem onClick={() => handleTogglePin(n)}>
                        {n.pinned ? "Unpin" : "Pin"}
                      </DropdownItem>
                      {tab === "withme" && (
                        <DropdownItem onClick={() => handleHide(n.shortcode, !n.hidden)}>
                          {n.hidden ? "Unhide" : "Hide"}
                        </DropdownItem>
                      )}
                      {tab === "saved" && (
                        <DropdownItem destructive onClick={() => handleRemove(n.shortcode)}>
                          Remove from my shared notes
                        </DropdownItem>
                      )}
                    </Dropdown>
                  </div>
                )}
              </div>
              );
            })
          )}
        </div>
      )}

      {/* Paste a link — the surviving "Add" affordance for out-of-app shares */}
      <div className="flex-none border-t border-[var(--color-hairline-soft)] p-2">
        <div className="flex items-center gap-1.5">
          <input
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAddLink()}
            placeholder="Paste a justnoted.app/n/… link"
            className="flex-1 h-9 px-3 text-[12.5px] bg-[var(--color-raised-soft)] border border-transparent rounded-[var(--radius-8)] text-[var(--color-ink-1)] placeholder:text-[var(--color-ink-5)] focus:border-[var(--color-accent-fill)] focus:bg-[var(--color-raised)] focus:outline-none transition-colors"
          />
          <button
            onClick={handleAddLink}
            disabled={adding || !linkInput.trim()}
            className="h-9 px-3 flex items-center gap-1 text-[13px] font-medium rounded-[var(--radius-8)] bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:opacity-90 transition-opacity disabled:opacity-40"
          >
            {adding ? <IconLoader2 size={14} className="animate-spin" /> : <IconPlus size={14} />}
            Add
          </button>
        </div>
      </div>
    </div>
  );
}
