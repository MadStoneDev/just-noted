"use client";

import React, { useCallback, useEffect, useState } from "react";
import { IconX } from "@tabler/icons-react";
import { useToast } from "@/components/ui/toast";
import {
  getPendingSuggestions,
  approveSuggestion,
  declineSuggestion,
  getAllRoadmapItems,
  createRoadmapItem,
  updateRoadmapItem,
  deleteRoadmapItem,
  ROADMAP_STATUSES,
  type PendingSuggestion,
  type AdminRoadmapItem,
  type RoadmapStatusValue,
} from "@/app/actions/adminActions";

const STATUS_LABEL: Record<string, string> = {
  under_review: "Under review",
  planned: "Planned",
  in_progress: "In progress",
  shipped: "Shipped",
  declined: "Declined",
};

const SECTIONS = ["Roadmap suggestions", "Roadmap items", "Users", "Notes"] as const;
type Section = (typeof SECTIONS)[number];

// Admin dashboard (role >= 10). Settings-style: section nav + main panel. P1
// ships the shell + working roadmap-suggestion moderation; the rest are stubs.
export default function AdminView({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<Section>("Roadmap suggestions");

  return (
    <div className="flex-1 flex min-h-0 bg-[var(--color-canvas)]">
      {/* Section nav */}
      <div className="w-[220px] shrink-0 border-r border-[var(--color-hairline)] p-3 hidden md:block">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-[var(--color-ink-1)] tracking-tight">Admin</h2>
        </div>
        <nav className="flex flex-col gap-0.5">
          {SECTIONS.map((s) => (
            <button
              key={s}
              onClick={() => setSection(s)}
              className={`text-left px-2.5 py-2 rounded-[var(--radius-8)] text-[13px] transition-colors ${
                section === s
                  ? "bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                  : "text-[var(--color-ink-2)] hover:bg-[var(--color-raised-soft)]"
              }`}
            >
              {s}
            </button>
          ))}
        </nav>
      </div>

      {/* Main panel */}
      <div className="flex-1 overflow-y-auto scrollbar-thin">
        <div className="mx-auto max-w-[820px] px-6 md:px-10 py-8">
          <div className="flex items-start justify-between gap-4 mb-6">
            <h1 className="font-[family-name:var(--font-editor)] text-[30px] leading-[1.05] font-medium tracking-[-0.01em] text-[var(--color-ink)]">
              {section}
            </h1>
            <button
              onClick={onClose}
              aria-label="Close admin"
              className="flex items-center justify-center w-8 h-8 rounded-[var(--radius-7)] text-[var(--color-ink-4)] hover:bg-[var(--color-raised-soft)] hover:text-[var(--color-ink-1)] transition-colors"
            >
              <IconX size={16} />
            </button>
          </div>

          {/* Mobile section switcher */}
          <div className="md:hidden mb-5 flex flex-wrap gap-1.5">
            {SECTIONS.map((s) => (
              <button
                key={s}
                onClick={() => setSection(s)}
                className={`px-2.5 py-1 rounded-[var(--radius-6)] text-[12px] transition-colors ${
                  section === s
                    ? "bg-[var(--color-accent-tint)] text-[var(--color-accent-text)]"
                    : "text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]"
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          {section === "Roadmap suggestions" ? (
            <SuggestionsPanel />
          ) : section === "Roadmap items" ? (
            <RoadmapItemsPanel />
          ) : (
            <p className="text-[13.5px] text-[var(--color-ink-4)] leading-[1.6]">
              {section} management is coming here. For now, {section === "Users"
                ? "manage users (roles, Scribe comps)"
                : "review notes"}{" "}
              via SQL.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function SuggestionsPanel() {
  const { showSuccess, showError } = useToast();
  const [items, setItems] = useState<PendingSuggestion[] | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  useEffect(() => {
    getPendingSuggestions().then(setItems).catch(() => setItems([]));
  }, []);

  const act = useCallback(
    async (id: string, kind: "approve" | "decline") => {
      if (busy.has(id)) return;
      setBusy((s) => new Set(s).add(id));
      try {
        const res = kind === "approve" ? await approveSuggestion(id) : await declineSuggestion(id);
        if (res.success) {
          setItems((prev) => (prev ?? []).filter((it) => it.id !== id));
          showSuccess(kind === "approve" ? "Published to the roadmap." : "Declined.");
        } else {
          showError("Action failed — try again.");
        }
      } catch {
        showError("Action failed — try again.");
      } finally {
        setBusy((s) => {
          const n = new Set(s);
          n.delete(id);
          return n;
        });
      }
    },
    [busy, showSuccess, showError],
  );

  if (items === null) {
    return <div className="space-y-2">{[0, 1].map((i) => <div key={i} className="skeleton h-20 w-full rounded-[var(--radius-10)]" />)}</div>;
  }
  if (items.length === 0) {
    return <p className="text-[13.5px] text-[var(--color-ink-4)]">No suggestions waiting for review.</p>;
  }

  return (
    <div className="flex flex-col gap-2.5">
      {items.map((it) => (
        <div key={it.id} className="rounded-[var(--radius-12)] border border-[var(--color-hairline)] bg-[var(--color-panel-alt)] p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[14px] font-medium text-[var(--color-ink-1)]">{it.title}</div>
              {it.body && <div className="mt-1 text-[12.5px] leading-[1.55] text-[var(--color-ink-4)]">{it.body}</div>}
              <div className="mt-1.5 text-[11px] font-[family-name:var(--font-meta)] text-[var(--color-ink-5)]">
                {it.vote_count} vote{it.vote_count === 1 ? "" : "s"} · {new Date(it.created_at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => act(it.id, "decline")}
                disabled={busy.has(it.id)}
                className="h-8 px-3 rounded-[var(--radius-7)] text-[12.5px] font-medium border border-[var(--color-border-control)] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)] transition-colors disabled:opacity-50"
              >
                Decline
              </button>
              <button
                onClick={() => act(it.id, "approve")}
                disabled={busy.has(it.id)}
                className="h-8 px-3 rounded-[var(--radius-7)] text-[12.5px] font-medium bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:bg-[var(--color-accent-deep)] transition-colors disabled:opacity-50"
              >
                Approve
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

const INPUT_CLS =
  "w-full bg-transparent text-[13px] text-[var(--color-ink-1)] placeholder:text-[var(--color-ink-5)] focus:outline-none";
const SELECT_CLS =
  "h-7 rounded-[var(--radius-6)] border border-[var(--color-border-control)] bg-[var(--color-raised)] text-[12px] text-[var(--color-ink-2)] px-1.5 focus:outline-none";

function RoadmapItemsPanel() {
  const { showSuccess, showError } = useToast();
  const [items, setItems] = useState<AdminRoadmapItem[] | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ title: "", body: "" });
  const [creating, setCreating] = useState(false);
  const [nt, setNt] = useState("");
  const [nb, setNb] = useState("");
  const [ns, setNs] = useState<RoadmapStatusValue>("planned");

  const load = useCallback(() => {
    getAllRoadmapItems().then(setItems).catch(() => setItems([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  const patch = useCallback(
    async (id: string, fields: Partial<AdminRoadmapItem>) => {
      setItems((prev) => (prev ?? []).map((it) => (it.id === id ? { ...it, ...fields } : it)));
      const res = await updateRoadmapItem(id, fields as any);
      if (!res.success) { showError("Update failed."); load(); }
    },
    [showError, load],
  );

  const add = useCallback(async () => {
    if (!nt.trim() || creating) return;
    setCreating(true);
    const res = await createRoadmapItem({ title: nt, body: nb, status: ns, is_public: true });
    setCreating(false);
    if (res.success) { setNt(""); setNb(""); setNs("planned"); showSuccess("Item added."); load(); }
    else showError(res.error || "Couldn't add.");
  }, [nt, nb, ns, creating, showSuccess, showError, load]);

  const remove = useCallback(
    async (id: string) => {
      if (!window.confirm("Delete this roadmap item permanently?")) return;
      const res = await deleteRoadmapItem(id);
      if (res.success) { setItems((prev) => (prev ?? []).filter((it) => it.id !== id)); showSuccess("Deleted."); }
      else showError("Delete failed.");
    },
    [showSuccess, showError],
  );

  if (items === null) {
    return <div className="space-y-2">{[0, 1].map((i) => <div key={i} className="skeleton h-16 w-full rounded-[var(--radius-10)]" />)}</div>;
  }

  return (
    <div className="space-y-5">
      {/* New item */}
      <div className="rounded-[var(--radius-12)] border border-[var(--color-hairline)] bg-[var(--color-panel-alt)] p-4">
        <input value={nt} onChange={(e) => setNt(e.target.value)} placeholder="New item title" maxLength={120} className={`${INPUT_CLS} text-[14px] mb-2`} />
        <textarea value={nb} onChange={(e) => setNb(e.target.value)} placeholder="Description (shown on the card)" rows={2} maxLength={2000} className={`${INPUT_CLS} resize-none mb-2`} />
        <div className="flex items-center justify-between gap-2">
          <select value={ns} onChange={(e) => setNs(e.target.value as RoadmapStatusValue)} className={SELECT_CLS}>
            {ROADMAP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <button onClick={add} disabled={creating || !nt.trim()} className="h-8 px-3 rounded-[var(--radius-7)] text-[12.5px] font-medium bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)] hover:bg-[var(--color-accent-deep)] transition-colors disabled:opacity-60">
            {creating ? "Adding…" : "Add item"}
          </button>
        </div>
      </div>

      {/* Items */}
      {items.length === 0 ? (
        <p className="text-[13.5px] text-[var(--color-ink-4)]">No items yet.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {items.map((it) => (
            <div key={it.id} className="rounded-[var(--radius-10)] border border-[var(--color-hairline)] bg-[var(--color-panel-alt)] p-3">
              {editingId === it.id ? (
                <div className="space-y-2">
                  <input value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} className={`${INPUT_CLS} text-[14px]`} />
                  <textarea value={draft.body} onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))} rows={2} className={`${INPUT_CLS} resize-none`} />
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setEditingId(null)} className="h-7 px-2.5 rounded-[var(--radius-6)] text-[12px] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]">Cancel</button>
                    <button onClick={async () => { await patch(it.id, { title: draft.title, body: draft.body }); setEditingId(null); }} className="h-7 px-2.5 rounded-[var(--radius-6)] text-[12px] font-medium bg-[var(--color-accent-fill)] text-[var(--color-accent-on-fill)]">Save</button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium text-[var(--color-ink-1)]">{it.title}</div>
                      {it.body && <div className="mt-0.5 text-[12px] leading-[1.5] text-[var(--color-ink-4)]">{it.body}</div>}
                    </div>
                    <span className="text-[11px] font-[family-name:var(--font-meta)] text-[var(--color-ink-5)] shrink-0">{it.vote_count} ▲</span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <select value={it.status} onChange={(e) => patch(it.id, { status: e.target.value })} className={SELECT_CLS}>
                      {ROADMAP_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                    </select>
                    <label className="flex items-center gap-1 text-[12px] text-[var(--color-ink-3)]">
                      <input type="checkbox" checked={it.is_public} onChange={(e) => patch(it.id, { is_public: e.target.checked })} />
                      Public
                    </label>
                    <label className="flex items-center gap-1 text-[12px] text-[var(--color-ink-3)]">
                      #
                      <input type="number" value={it.sort_order} onChange={(e) => patch(it.id, { sort_order: parseInt(e.target.value, 10) || 0 })} className="w-14 h-7 rounded-[var(--radius-6)] border border-[var(--color-border-control)] bg-[var(--color-raised)] text-[12px] text-[var(--color-ink-2)] px-1.5 focus:outline-none" />
                    </label>
                    <div className="flex-1" />
                    <button onClick={() => { setDraft({ title: it.title, body: it.body }); setEditingId(it.id); }} className="h-7 px-2.5 rounded-[var(--radius-6)] text-[12px] text-[var(--color-ink-3)] hover:bg-[var(--color-raised-soft)]">Edit</button>
                    <button onClick={() => remove(it.id)} className="h-7 px-2.5 rounded-[var(--radius-6)] text-[12px] text-[var(--color-danger)] hover:bg-[var(--color-raised-soft)]">Delete</button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
