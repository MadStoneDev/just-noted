// Typing across an editor swap. When a note leaves live collaboration the
// owner's editor is replaced by a plain one (a remount); between the old one
// going and the new one taking focus, keystrokes land on the page and are lost.
// Hold them from the moment the swap starts, then type them into the new
// editor once it has focus (see active-note-editor's exitCollab / focus effect).

export type HeldKey = { kind: "text"; text: string } | { kind: "enter" } | { kind: "backspace" };

/** The keys worth holding: printable characters, Enter, Backspace (no shortcuts). */
export function heldKeyFor(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "isComposing">): HeldKey | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  if (e.key === "Enter") return { kind: "enter" };
  if (e.key === "Backspace") return { kind: "backspace" };
  if (e.key.length === 1) return { kind: "text", text: e.key };
  return null;
}

/** Fold held keys into what to type: runs of text and paragraph breaks (Backspace undoes a held key). */
export function replayPlan(keys: HeldKey[]): ({ kind: "text"; text: string } | { kind: "enter" })[] {
  const out: ({ kind: "text"; text: string } | { kind: "enter" })[] = [];
  for (const k of keys) {
    if (k.kind === "backspace") {
      const last = out[out.length - 1];
      if (!last) continue; // nothing held to undo: the editor's own text stays
      if (last.kind === "enter") out.pop();
      else if (last.text.length > 1) last.text = last.text.slice(0, -1);
      else out.pop();
    } else if (k.kind === "enter") out.push({ kind: "enter" });
    else {
      const last = out[out.length - 1];
      if (last?.kind === "text") last.text += k.text;
      else out.push({ kind: "text", text: k.text });
    }
  }
  return out;
}

let held: HeldKey[] | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;

function onKeyDown(e: KeyboardEvent) {
  if (!held) return;
  const k = heldKeyFor(e);
  if (!k) return;
  e.preventDefault();
  e.stopPropagation();
  held.push(k);
}

function stop() {
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = null;
  window.removeEventListener("keydown", onKeyDown, true);
}

/** Start holding keystrokes (the editor is about to be swapped). Gives up after `maxMs`. */
export function holdKeysForSwap(maxMs = 4000): void {
  if (typeof window === "undefined") return;
  stop();
  held = [];
  window.addEventListener("keydown", onKeyDown, true);
  stopTimer = setTimeout(() => {
    stop();
    held = null;
  }, maxMs);
}

/** The new editor has focus (caret placed): type what was held into it. */
export function replayHeldKeys(): void {
  if (!held) return;
  const keys = held;
  held = null;
  stop();
  for (const step of replayPlan(keys)) {
    if (step.kind === "enter") document.execCommand("insertParagraph");
    else document.execCommand("insertText", false, step.text);
  }
}
