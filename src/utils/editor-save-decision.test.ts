import { describe, it, expect } from "vitest";
import { decideEditorChange, isEditingInputEvent, localEditForReturn, shouldAdoptIncoming, LOAD_EMISSION_WINDOW_MS } from "./editor-save-decision";
import { sameNoteContent } from "./notes-utils";

// A note with headings, lists, bold, inline code and links — the kind of
// content whose Milkdown round-trip re-serialises to slightly different bytes.
const STORED = [
  "# Heading",
  "",
  "Some **bold** text and `inline code` and a [link](https://example.com).",
  "",
  "- one",
  "- two",
  "- three",
  "",
  "1. first",
  "2. second",
].join("\n");

// What the editor emits on mount: same meaning, different bytes (escaped chars,
// list markers, a trailing newline — exactly the harmless drift we must ignore).
const RESERIALIZED = [
  "# Heading",
  "",
  "Some **bold** text and `inline code` and a [link](https://example.com).",
  "",
  "*   one",
  "*   two",
  "*   three",
  "",
  "1.  first",
  "2.  second",
  "",
].join("\n");

describe("decideEditorChange", () => {
  it("does NOT save when a rich-markdown note loads (first emission after mount)", () => {
    const decision = decideEditorChange({
      value: RESERIALIZED,
      baseline: STORED,
      awaitingLoadEmission: true,
      userInputSinceMount: false,
      msSinceMount: 5, // the re-serialisation lands synchronously on mount
    });
    expect(decision.persist).toBe(false);
    expect(decision.adoptBaseline).toBe(true);
  });

  it("adopts the re-serialisation as the baseline even though the bytes differ", () => {
    const decision = decideEditorChange({
      value: RESERIALIZED,
      baseline: STORED,
      awaitingLoadEmission: true,
      userInputSinceMount: false,
      msSinceMount: 0,
    });
    // value !== baseline, yet it must not be treated as an edit.
    expect(RESERIALIZED).not.toEqual(STORED);
    expect(decision.adoptBaseline).toBe(true);
    expect(decision.persist).toBe(false);
  });

  it("persists a real edit made after the note has loaded", () => {
    const decision = decideEditorChange({
      value: STORED + "\n\nA new paragraph I typed.",
      baseline: STORED,
      awaitingLoadEmission: false,
      userInputSinceMount: false,
      msSinceMount: 8000,
    });
    expect(decision.persist).toBe(true);
    expect(decision.adoptBaseline).toBe(false);
  });

  it("does nothing when the emission equals the baseline", () => {
    const decision = decideEditorChange({
      value: STORED,
      baseline: STORED,
      awaitingLoadEmission: false,
      userInputSinceMount: false,
      msSinceMount: 8000,
    });
    expect(decision.persist).toBe(false);
    expect(decision.adoptBaseline).toBe(false);
  });

  it("persists the first keystroke in an empty new note (never armed)", () => {
    // Empty notes have no stored content to re-serialise, so awaitingLoadEmission
    // is false — the first character must save (regression guard for new notes).
    const decision = decideEditorChange({
      value: "h",
      baseline: "",
      awaitingLoadEmission: false,
      userInputSinceMount: false,
      msSinceMount: 20,
    });
    expect(decision.persist).toBe(true);
  });

  it("treats a late first emission as a real edit, not a load baseline", () => {
    // If no mount re-serialisation ever fired (already-canonical content), a
    // keystroke well past the window is a genuine edit and must save — it must
    // not be silently swallowed as the load baseline.
    const decision = decideEditorChange({
      value: STORED + " edited",
      baseline: STORED,
      awaitingLoadEmission: true,
      userInputSinceMount: false,
      msSinceMount: LOAD_EMISSION_WINDOW_MS + 500,
    });
    expect(decision.persist).toBe(true);
    expect(decision.adoptBaseline).toBe(false);
  });

  // Ticket: saving-stuck-after-load-window-keystroke. A keystroke inside the
  // load window was adopted as the baseline: never saved, and the editor's
  // baseline then disagreed with useAutoSave's.
  it("persists a keystroke inside the load window once the user has input", () => {
    const decision = decideEditorChange({
      value: STORED + "Q",
      baseline: STORED,
      awaitingLoadEmission: true,
      userInputSinceMount: true,
      msSinceMount: 250,
    });
    expect(decision.adoptBaseline).toBe(false);
    expect(decision.persist).toBe(true);
  });

  it("persists a combined load re-serialisation + keystroke as an edit", () => {
    // The user typed before the (debounced) load emission arrived: one emission
    // carries both. It is an edit — saving the harmless normalisation with it is fine.
    const decision = decideEditorChange({
      value: RESERIALIZED + "Q",
      baseline: STORED,
      awaitingLoadEmission: true,
      userInputSinceMount: true,
      msSinceMount: 120,
    });
    expect(decision.persist).toBe(true);
  });

  it("still adopts the load emission when it lands before any input", () => {
    const decision = decideEditorChange({
      value: RESERIALIZED,
      baseline: STORED,
      awaitingLoadEmission: true,
      userInputSinceMount: false,
      msSinceMount: 300,
    });
    expect(decision.adoptBaseline).toBe(true);
    expect(decision.persist).toBe(false);
  });

  it("flags an edit back to the saved text", () => {
    const decision = decideEditorChange({
      value: STORED,
      baseline: STORED,
      awaitingLoadEmission: false,
      userInputSinceMount: true,
      msSinceMount: 3000,
    });
    expect(decision).toEqual({ adoptBaseline: false, persist: false, backToBaseline: true });
  });
});

describe("isEditingInputEvent", () => {
  it("counts text input, paste, drop, cut and IME composition", () => {
    for (const type of ["beforeinput", "paste", "drop", "cut", "compositionstart"]) {
      expect(isEditingInputEvent({ type })).toBe(true);
    }
  });

  it("counts editing keys (ProseMirror handles some on keydown, with no beforeinput)", () => {
    for (const key of ["q", "Q", " ", "Enter", "Backspace", "Delete", "Tab"]) {
      expect(isEditingInputEvent({ type: "keydown", key })).toBe(true);
    }
    expect(isEditingInputEvent({ type: "keydown", key: "b", ctrlKey: true })).toBe(true); // bold
    expect(isEditingInputEvent({ type: "keydown", key: "v", metaKey: true })).toBe(true); // paste
  });

  it("ignores navigation, modifiers, F-keys, copy and select-all", () => {
    for (const key of ["ArrowLeft", "End", "Home", "PageDown", "Shift", "Control", "Meta", "Escape", "F5", "F12"]) {
      expect(isEditingInputEvent({ type: "keydown", key })).toBe(false);
    }
    expect(isEditingInputEvent({ type: "keydown", key: "c", ctrlKey: true })).toBe(false);
    expect(isEditingInputEvent({ type: "keydown", key: "a", metaKey: true })).toBe(false);
    expect(isEditingInputEvent({ type: "focus" })).toBe(false);
    expect(isEditingInputEvent({ type: "pointerdown" })).toBe(false);
  });
});

// Back on the baseline before a save went out: which localEdit mark the cached
// copy gets. Clearing it for text that never synced makes that text look synced
// (never uploaded, later replaced by the older server copy).
describe("localEditForReturn", () => {
  const base = { same: sameNoteContent, confirmedContent: null as string | null };

  it("opened on unsynced text: the exact mark from open comes back", () => {
    expect(
      localEditForReturn({ ...base, value: "offline text", openingContent: "offline text", openingMark: 1234 }),
    ).toBe(1234);
  });

  it("opened on unsynced text with no stamp known: still unsynced", () => {
    expect(
      localEditForReturn({ ...base, value: "offline text", openingContent: "offline text", openingMark: true }),
    ).toBe(true);
  });

  it("opened on synced text: stays clean", () => {
    expect(
      localEditForReturn({ ...base, value: "server text", openingContent: "server text", openingMark: false }),
    ).toBe(false);
  });

  it("text this editor saw land: cleared, even if it opened unsynced", () => {
    expect(
      localEditForReturn({
        ...base,
        value: "saved here",
        confirmedContent: "saved here",
        openingContent: "offline text",
        openingMark: 1234,
      }),
    ).toBe(false);
    expect(
      localEditForReturn({
        ...base,
        value: "offline text",
        confirmedContent: "offline text",
        openingContent: "offline text",
        openingMark: 1234,
      }),
    ).toBe(false);
  });

  it("any other text never confirmed here: kept unsynced", () => {
    expect(
      localEditForReturn({
        ...base,
        value: "something else",
        confirmedContent: "saved here",
        openingContent: "server text",
        openingMark: false,
      }),
    ).toBe(true);
  });

  it("compares through `same` (trailing whitespace / line endings forgiven)", () => {
    expect(
      localEditForReturn({ ...base, value: "offline text\r\n", openingContent: "offline text", openingMark: 99 }),
    ).toBe(99);
  });
});

describe("shouldAdoptIncoming (the last local edit wins)", () => {
  const UNTICKED = "- [ ] buy milk";
  const TICKED = "- [x] buy milk";
  const base = { incoming: TICKED, incomingVersion: 3, editorText: UNTICKED, lastSaved: UNTICKED, baseVersion: 2, saveInFlight: false };

  it("adopts a newer version from elsewhere when the editor has nothing pending", () => {
    expect(shouldAdoptIncoming(base)).toBe(true);
  });

  it("never while a save of ours is in flight: the tick's save landing after an untick", () => {
    // Tick → save S1 out (v2). Untick → text is back on the baseline, nothing
    // new queued. S1 lands: the store has TICKED at v3 before the editor has
    // recorded S1 as saved (lastSaved / base still the old ones).
    expect(shouldAdoptIncoming({ ...base, saveInFlight: true })).toBe(false);
  });

  it("never over unsaved text, whatever the version", () => {
    expect(shouldAdoptIncoming({ ...base, editorText: UNTICKED, lastSaved: TICKED, incomingVersion: 99 })).toBe(false);
  });

  it("never our own echo or anything older than the editor's base", () => {
    expect(shouldAdoptIncoming({ ...base, incomingVersion: 2 })).toBe(false);
    expect(shouldAdoptIncoming({ ...base, incomingVersion: 1 })).toBe(false);
  });

  it("nothing to adopt when the text is the same", () => {
    expect(shouldAdoptIncoming({ ...base, incoming: UNTICKED })).toBe(false);
  });

  it("without versions to compare, only the pending checks apply", () => {
    expect(shouldAdoptIncoming({ ...base, incomingVersion: undefined, baseVersion: undefined })).toBe(true);
    expect(shouldAdoptIncoming({ ...base, incomingVersion: undefined, saveInFlight: true })).toBe(false);
  });
});
