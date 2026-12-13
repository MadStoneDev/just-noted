import { describe, expect, it } from "vitest";
import { liveDot, toMs, ownNoteHeader, peopleIcon, sharedNoteHeader, syncDotTone } from "./note-header";
import { noteSyncView, type NoteSyncInput } from "../sync/sync-status";

const base: NoteSyncInput = { ops: 0, attempts: 0, lastError: null, sending: false, online: true, serverNotReady: false, accountOps: 0, problemAfter: 5 };
const view = (p: Partial<NoteSyncInput>) => noteSyncView({ ...base, ...p });
const NOW = Date.parse("2026-12-13T10:00:00Z");

describe("syncDotTone", () => {
  it("green synced, grey waiting, amber problem", () => {
    expect(syncDotTone(view({}))).toBe("green");
    expect(syncDotTone(view({ ops: 1 }))).toBe("grey"); // saving
    expect(syncDotTone(view({ ops: 1, online: false }))).toBe("grey");
    expect(syncDotTone(view({ ops: 1, serverNotReady: true }))).toBe("grey");
    expect(syncDotTone(view({ ops: 1, attempts: 1 }))).toBe("amber"); // not saved
    expect(syncDotTone(view({ ops: 1, attempts: 5 }))).toBe("amber"); // sync problem
  });
});

describe("ownNoteHeader", () => {
  it("an account note: Synced · edited just now, with the dot", () => {
    const h = ownNoteHeader({ noteId: "a", title: "Plan", updatedAt: NOW - 10_000, sync: view({}), bannerLine: null, now: NOW });
    expect(h).toEqual({
      noteId: "a",
      title: "Plan",
      editable: true,
      placeholder: "Untitled",
      banner: [],
      status: { text: "Synced · edited just now", dot: "green", dotLabel: "Synced. Sync status" },
    });
  });
  it("a local note: no dot", () => {
    const h = ownNoteHeader({ noteId: "a", title: "", updatedAt: NOW - 5 * 60_000, sync: null, bannerLine: null, now: NOW });
    expect(h.status).toEqual({ text: "On this phone · edited 5m ago", dot: null, dotLabel: "" });
  });
  it("edited after the clock last ticked: just now", () => {
    const h = ownNoteHeader({ noteId: "a", title: "x", updatedAt: NOW + 20_000, sync: null, bannerLine: null, now: NOW });
    expect(h.status?.text).toBe("On this phone · edited just now");
  });
  it("collaborative: the banner line", () => {
    const h = ownNoteHeader({ noteId: "a", title: "x", updatedAt: NOW, sync: view({}), bannerLine: "Shared for editing · Live", now: NOW });
    expect(h.banner).toEqual(["Shared for editing · Live"]);
  });
});

describe("sharedNoteHeader", () => {
  it("view-only: read-only title, no dot", () => {
    const h = sharedNoteHeader({ noteId: "s", title: "Theirs", updatedAt: new Date(NOW - 2 * 3_600_000).toISOString(), banner: ["Shared by @ann · Can view"], live: null, now: NOW });
    expect(h.editable).toBe(false);
    expect(h.status).toEqual({ text: "edited 2h ago", dot: null, dotLabel: "" });
  });
  it("live: the connection's dot", () => {
    const h = sharedNoteHeader({ noteId: "s", title: "T", updatedAt: undefined, banner: [], live: liveDot("ready", true), now: NOW });
    expect(h.status).toEqual({ text: "Live", dot: "green", dotLabel: "Live. Sync status" });
  });
});

describe("liveDot", () => {
  it("off: none; offline is grey, never a problem", () => {
    expect(liveDot("off", true)).toBeNull();
    expect(liveDot("unavailable", false)?.tone).toBe("grey");
    expect(liveDot("connecting", true)?.tone).toBe("grey");
    expect(liveDot("unavailable", true)?.tone).toBe("amber");
  });
});

describe("peopleIcon", () => {
  it("shared notes only; grey when view-only", () => {
    expect(peopleIcon(null)).toBeNull();
    expect(peopleIcon({ mine: true, canEdit: true })?.tone).toBe("accent");
    expect(peopleIcon({ mine: false, canEdit: true })?.tone).toBe("accent");
    expect(peopleIcon({ mine: false, canEdit: false })).toEqual({ tone: "grey", label: "Shared with you, view only. Share details" });
  });
});

describe("toMs", () => {
  it("reads the server's microsecond ISO text; unknown is null", () => {
    expect(toMs("2026-12-13T10:00:00.123456+00:00")).toBe(Date.parse("2026-12-13T10:00:00.123Z"));
    expect(toMs(null)).toBeNull();
    expect(toMs("")).toBeNull();
    expect(toMs(0)).toBeNull();
    expect(toMs("garbage")).toBeNull();
  });
});
