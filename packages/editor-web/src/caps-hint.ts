// "Caps Lock looks to be on" (the app's WebView editor). On a phone keyboard,
// Shift+Enter needs Shift, and a double tap on Shift is Caps Lock: after a
// soft line break, people often go on typing in capitals by accident.
//
// After a soft line break (Shift+Enter, Gboard's insertLineBreak, the bar's
// line-break button), the next letters typed on that line are watched:
//   - 3 capitals before any lowercase letter: show the hint, once. It isn't
//     armed again until the next soft break.
//   - a lowercase letter first: nothing, and stop watching.
// While the hint shows, any lowercase letter typed hides it at once. (The app
// fades it after a few seconds on its own, even while typing goes on.)

import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/prose/state";
import { ReplaceStep, ReplaceAroundStep } from "@milkdown/prose/transform";
import { $prose } from "@milkdown/utils";

/** How many capitals in a row count as Caps Lock. */
export const CAPS_LETTERS = 3;

export type CapsVerdict = "wait" | "caps" | "lower";

/** Letters only (digits, spaces and punctuation don't count either way). */
export function capsVerdict(text: string, min = CAPS_LETTERS): CapsVerdict {
  let upper = 0;
  for (const ch of text) {
    const lo = ch.toLowerCase();
    const up = ch.toUpperCase();
    if (lo === up) continue; // not a cased letter
    if (ch === lo) return "lower";
    upper++;
    if (upper >= min) return "caps";
  }
  return "wait";
}

export function hasLowercaseLetter(text: string): boolean {
  for (const ch of text) {
    const lo = ch.toLowerCase();
    if (lo !== ch.toUpperCase() && ch === lo) return true;
  }
  return false;
}

interface CapsState {
  /** Just after the soft break being watched (mapped through edits), or null. */
  armPos: number | null;
  /** Bumped on every new soft break. */
  armId: number;
  /** Text the last transaction inserted (to spot a lowercase letter). */
  inserted: string;
}

export const capsHintKey = new PluginKey<CapsState>("jn-caps-hint");

/** Text inserted by a transaction's steps. */
export function insertedText(tr: Transaction): string {
  let out = "";
  for (const step of tr.steps) {
    if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) {
      const slice = (step as unknown as { slice: { content: { size: number; textBetween(a: number, b: number, sep?: string): string } } }).slice;
      out += slice.content.textBetween(0, slice.content.size, "\n");
    }
  }
  return out;
}

/** Did this transaction put a soft break (hard_break) right before the caret? */
function addedSoftBreak(tr: Transaction): boolean {
  if (!tr.docChanged || !tr.selection.empty) return false;
  if (tr.doc.content.size <= tr.before.content.size) return false;
  const before = tr.selection.$head.nodeBefore;
  return !!before && before.type.name === "hardbreak";
}

export function capsHintState(state: EditorState): CapsState | undefined {
  return capsHintKey.getState(state);
}

/**
 * The plugin. `onChange(true)` shows the hint, `onChange(false)` hides it.
 */
export function capsLockHintPlugin(onChange: (show: boolean) => void): Plugin<CapsState> {
  return new Plugin<CapsState>({
    key: capsHintKey,
    state: {
      init: () => ({ armPos: null, armId: 0, inserted: "" }),
      apply(tr, prev) {
        // The text the last document change inserted (a selection-only
        // follow-up transaction keeps it).
        if (!tr.docChanged) return prev;
        const inserted = insertedText(tr);
        if (addedSoftBreak(tr)) return { armPos: tr.selection.head, armId: prev.armId + 1, inserted };
        if (prev.armPos === null) return { ...prev, inserted };
        // Still watching while the break is still right there (Milkdown
        // rewrites a new hard break's attributes in a follow-up step, which
        // a plain "was it deleted" check takes for a deletion).
        const pos = tr.mapping.map(prev.armPos, -1);
        let still = false;
        try {
          still = tr.doc.resolve(pos).nodeBefore?.type.name === "hardbreak";
        } catch {}
        return { armPos: still ? pos : null, armId: prev.armId, inserted };
      },
    },
    view: () => {
      let handledArm = 0;
      let shown = false;
      const set = (v: boolean) => {
        if (v === shown) return;
        shown = v;
        onChange(v);
      };
      return {
        update(view, prevState) {
          const st = capsHintKey.getState(view.state);
          if (!st) return;
          if (view.state.doc !== prevState.doc && shown && hasLowercaseLetter(st.inserted)) set(false);
          if (st.armPos === null || st.armId === handledArm) return;
          const { $head, empty } = view.state.selection;
          const armPos = Math.min(st.armPos, view.state.doc.content.size);
          const $arm = view.state.doc.resolve(armPos);
          // Moved off the line (or before the break): stop watching.
          if (!empty || $head.parent !== $arm.parent || $head.pos < armPos) {
            if (view.state.doc !== prevState.doc || $head.parent !== $arm.parent) handledArm = st.armId;
            return;
          }
          const verdict = capsVerdict(view.state.doc.textBetween(armPos, $head.pos, "\n", "\n"));
          if (verdict === "wait") return;
          handledArm = st.armId;
          if (verdict === "caps") set(true);
        },
        destroy() {
          set(false);
        },
      };
    },
  });
}

/** Milkdown wrapper. */
export const capsLockHint = (onChange: (show: boolean) => void) => $prose(() => capsLockHintPlugin(onChange));
