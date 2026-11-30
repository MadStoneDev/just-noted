// ProseMirror plugins the JustNoted editor adds on top of Milkdown's presets,
// shared by the web editor (src/components/editor/milkdown-editor.tsx) and the
// app's WebView editor (src/webview/main.ts), so both edit a note the same way.

import { parserCtx } from "@milkdown/core";
import { $prose } from "@milkdown/utils";
import { keymap } from "@milkdown/prose/keymap";
import { Plugin, PluginKey } from "@milkdown/prose/state";
import { Slice } from "@milkdown/prose/model";

// Markdown-on-paste. When someone pastes plain text that contains Markdown
// (### headings, **bold**, - lists, > quotes, ``` fences, [links](…)), convert
// it to real formatting instead of dropping the literal characters in. Rich
// HTML pastes (from web pages) already carry structure, so those fall through
// to ProseMirror's default handler untouched — this only rescues plain-text
// sources like AI chats, code editors and terminals.
const MD_BLOCK = /(^|\n)[ \t]{0,3}(#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]|>[ \t]?|```|~~~)/;
const MD_INLINE = /\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|`[^`\n]+`|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\n]+\)/;
const RICH_HTML = /<(h[1-6]|ul|ol|li|pre|blockquote|table|thead|tbody|tr|td|th|img|a|strong|b|em|i|code|hr)\b/i;

export const markdownPaste = $prose((ctx) =>
  new Plugin({
    key: new PluginKey("jn-markdown-paste"),
    props: {
      handlePaste: (view, event) => {
        if (!view.editable) return false;
        const cd = event.clipboardData;
        if (!cd) return false;
        const text = cd.getData("text/plain");
        if (!text || !text.trim()) return false;
        // Respect genuinely structured HTML — let the default paste keep it.
        const html = cd.getData("text/html");
        if (html && RICH_HTML.test(html)) return false;
        // Only intervene when the text actually looks like Markdown, so plain
        // prose keeps its exact characters.
        if (!MD_BLOCK.test(text) && !MD_INLINE.test(text)) return false;
        let doc;
        try {
          doc = ctx.get(parserCtx)(text);
        } catch {
          return false;
        }
        if (!doc || doc.content.size === 0) return false;
        const slice = Slice.maxOpen(doc.content);
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        event.preventDefault();
        return true;
      },
    },
  })
);

export const codeBlockEscape = $prose(() =>
  keymap({
    ArrowDown: (state, dispatch) => {
      const { $head } = state.selection;
      if ($head.node().type.name !== "code_block") return false;
      // Only when cursor is on the last line
      const textAfterCursor = $head.node().textContent.substring($head.parentOffset);
      if (textAfterCursor.includes("\n")) return false;
      const afterPos = $head.after();
      // If code block is at the end of the document, insert a paragraph after it
      if (afterPos >= state.doc.content.size && dispatch) {
        const tr = state.tr.insert(afterPos, state.schema.nodes.paragraph.create());
        dispatch(tr.setSelection((tr.selection.constructor as any).near(tr.doc.resolve(afterPos + 1))));
        return true;
      }
      return false;
    },
    ArrowUp: (state, dispatch) => {
      const { $head } = state.selection;
      if ($head.node().type.name !== "code_block") return false;
      // Only when cursor is on the first line
      const textBeforeCursor = $head.node().textContent.substring(0, $head.parentOffset);
      if (textBeforeCursor.includes("\n")) return false;
      const beforePos = $head.before();
      // If code block is at the start of the document, insert a paragraph before it
      if (beforePos === 0 && dispatch) {
        const tr = state.tr.insert(0, state.schema.nodes.paragraph.create());
        dispatch(tr.setSelection((tr.selection.constructor as any).near(tr.doc.resolve(1))));
        return true;
      }
      return false;
    },
  })
);

// Backspace immediately after a markdown input rule fired (e.g. "1. " → a
// numbered list, "# " → a heading) should revert the conversion back to the
// literal text instead of deleting it. Milkdown's Backspace already chains
// undoInputRule, BUT a follow-up transaction (the trailing-paragraph plugin)
// clears prosemirror's input-rule undo state before Backspace is pressed, so the
// built-in behaviour never triggers. This plugin captures the undo info the
// moment a rule fires — surviving those follow-up transactions — and reverts it.
const inputRuleUndoKey = new PluginKey("jn-input-rule-undo");

interface InputRuleUndoable {
  transform: { steps: { invert(doc: unknown): unknown }[]; docs: unknown[] };
  from: number;
  to: number;
  text: string | null;
}

function readInputRulesUndoable(state: {
  plugins: readonly {
    spec: { isInputRules?: boolean };
    getState(s: unknown): unknown;
  }[];
}): InputRuleUndoable | null {
  for (const plugin of state.plugins) {
    if (plugin.spec?.isInputRules) {
      const stored = plugin.getState(state);
      if (stored) return stored as InputRuleUndoable;
    }
  }
  return null;
}

export const inputRuleUndo = $prose(
  () =>
    new Plugin<InputRuleUndoable | null>({
      key: inputRuleUndoKey,
      state: {
        init: () => null,
        apply(tr, value) {
          const meta = tr.getMeta(inputRuleUndoKey);
          if (meta !== undefined) return meta as InputRuleUndoable | null;
          // Follow-up transactions (e.g. the trailing paragraph) must not clear
          // the captured undo; only a real edit / selection change does.
          if (tr.getMeta("appendedTransaction")) return value;
          if (tr.docChanged || tr.selectionSet) return null;
          return value;
        },
      },
      // Runs after every plugin's apply, so the input-rules plugin's fresh undo
      // state is readable here even though this plugin is ordered before it.
      appendTransaction(_trs, _oldState, newState) {
        const undoable = readInputRulesUndoable(
          newState as unknown as Parameters<typeof readInputRulesUndoable>[0],
        );
        if (undoable && inputRuleUndoKey.getState(newState) == null) {
          return newState.tr
            .setMeta(inputRuleUndoKey, undoable)
            .setMeta("addToHistory", false);
        }
        return null;
      },
      props: {
        handleKeyDown(view, event) {
          if (
            event.key !== "Backspace" ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey
          ) {
            return false;
          }
          const undoable = inputRuleUndoKey.getState(view.state);
          if (!undoable) return false;

          const { transform, from, to, text } = undoable;
          const tr = view.state.tr;
          for (let j = transform.steps.length - 1; j >= 0; j--) {
            tr.step(transform.steps[j].invert(transform.docs[j]) as never);
          }
          if (text) {
            const marks = tr.doc.resolve(from).marks();
            tr.replaceWith(from, to, view.state.schema.text(text, marks));
          } else {
            tr.delete(from, to);
          }
          view.dispatch(tr);
          return true;
        },
      },
    }),
);
