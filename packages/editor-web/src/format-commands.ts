// Formatting commands and the toolbar's active state, shared by the web's
// toolbars (src/components/editor/use-format-commands.tsx wraps these in a
// React hook) and the app's native formatting bar (which sends `command`
// messages to the WebView editor, src/webview/main.ts). One implementation, so
// "Bold" or "Task list" does the same thing to a note on both clients.
//
// Framework-free: no React, no window.prompt. The caller supplies how to ask
// for a URL.

import type { Editor } from "@milkdown/core";
import { editorViewCtx } from "@milkdown/core";
import { callCommand } from "@milkdown/utils";
import { lift } from "@milkdown/prose/commands";
import { sinkListItem, liftListItem } from "@milkdown/prose/schema-list";
import type { EditorState } from "@milkdown/prose/state";
import type { EditorView } from "@milkdown/prose/view";
import {
  toggleStrongCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleLinkCommand,
  wrapInHeadingCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand,
  wrapInBlockquoteCommand,
  insertHrCommand,
  insertHardbreakCommand,
  insertImageCommand,
  turnIntoTextCommand,
  createCodeBlockCommand,
} from "@milkdown/preset-commonmark";
import { toggleStrikethroughCommand, insertTableCommand } from "@milkdown/preset-gfm";

import { EMPTY_ACTIVE, type ActiveState } from "./active-state";

export { EMPTY_ACTIVE, type ActiveState };

function isMarkActive(state: EditorState, markName: string): boolean {
  const markType = state.schema.marks[markName];
  if (!markType) return false;
  const { from, $from, to, empty } = state.selection;
  if (empty) return !!markType.isInSet(state.storedMarks || $from.marks());
  return state.doc.rangeHasMark(from, to, markType);
}

// The highlight colour under the caret/selection (first one found), or null.
function activeHighlightColor(state: EditorState): string | null {
  const markType = state.schema.marks.highlight;
  if (!markType) return null;
  const { from, $from, to, empty } = state.selection;
  if (empty) {
    const mark = markType.isInSet(state.storedMarks || $from.marks());
    return mark ? (mark.attrs.color as string) : null;
  }
  let color: string | null = null;
  state.doc.nodesBetween(from, to, (node) => {
    if (color) return false;
    const mark = node.marks.find((m) => m.type === markType);
    if (mark) color = mark.attrs.color as string;
    return true;
  });
  return color;
}

export function computeActive(state: EditorState): ActiveState {
  const { $from } = state.selection;
  const active: ActiveState = { ...EMPTY_ACTIVE };

  active.strong = isMarkActive(state, "strong");
  active.emphasis = isMarkActive(state, "emphasis");
  active.strike = isMarkActive(state, "strike_through");
  active.code = isMarkActive(state, "inlineCode");
  active.link = isMarkActive(state, "link");
  active.highlight = activeHighlightColor(state);

  const parent = $from.parent;
  if (parent.type.name === "heading") active.heading = parent.attrs.level as number;
  if (parent.type.name === "paragraph") active.paragraph = true;

  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    const name = node.type.name;
    if (name === "blockquote") active.blockquote = true;
    else if (name === "code_block") active.codeBlock = true;
    else if (name === "bullet_list") active.bulletList = true;
    else if (name === "ordered_list") active.orderedList = true;
    else if (name === "list_item" && node.attrs.checked != null) active.task = true;
  }

  return active;
}

export interface FormatActions {
  bold: () => void;
  italic: () => void;
  strike: () => void;
  code: () => void;
  toggleLink: () => void;
  paragraph: () => void;
  heading: (level: number) => void;
  list: (type: "bullet" | "ordered" | "task") => void;
  indent: () => void;
  outdent: () => void;
  blockquote: () => void;
  codeBlock: () => void;
  highlight: (color: string) => void;
  clearHighlight: () => void;
  table: () => void;
  image: () => void;
  hr: () => void;
  /** A soft line break, the same as Shift+Enter. */
  lineBreak: () => void;
  /**
   * The selected lines (or the caret's) become task items; when every list
   * item in the selection is already a task, they go back to bullets.
   */
  checklist: () => void;
}

export interface FormatOptions {
  /**
   * Called before every command is applied: a toolbar tap is user input, so
   * the caller ends its load window (see decideEditorChange). Without it, a
   * change made in the first second after mount was taken for the load
   * re-serialisation and never saved.
   */
  onBeforeEdit?: () => void;
  /** Ask for a URL (link, image). The web uses window.prompt. */
  askUrl: (label: string) => string | null | Promise<string | null>;
}

export function createFormatActions(getEditor: () => Editor | undefined, opts: FormatOptions): FormatActions {
  const withView = (fn: (view: EditorView, state: EditorState) => void) => {
    const editor = getEditor();
    if (!editor) return;
    opts.onBeforeEdit?.();
    try {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        fn(view, view.state);
      });
    } catch {}
  };

  const run = (cmd: Parameters<typeof callCommand>[0], payload?: unknown) => {
    const editor = getEditor();
    if (!editor) return;
    opts.onBeforeEdit?.();
    try {
      editor.action(callCommand(cmd, payload));
    } catch {}
  };

  const heading = (level: number) => {
    withView((view, state) => {
      const { $from } = state.selection;
      const currentNode = $from.parent;
      if (currentNode.type.name === "heading" && currentNode.attrs.level === level) {
        const paragraphType = state.schema.nodes.paragraph;
        if (paragraphType) {
          view.dispatch(state.tr.setBlockType($from.before($from.depth), $from.after($from.depth), paragraphType));
        }
      } else {
        run(wrapInHeadingCommand.key, level);
      }
    });
  };

  const indent = () => {
    withView((view, state) => {
      const itemType = state.schema.nodes.list_item;
      if (itemType) sinkListItem(itemType)(state, view.dispatch);
    });
  };

  const outdent = () => {
    withView((view, state) => {
      const itemType = state.schema.nodes.list_item;
      if (itemType) liftListItem(itemType)(state, view.dispatch);
    });
  };

  const image = () => {
    void Promise.resolve(opts.askUrl("Image URL:")).then((src) => {
      if (src) run(insertImageCommand.key, { src });
    });
  };

  const list = (type: "bullet" | "ordered" | "task") => {
    withView((view, state) => {
      const { $from } = state.selection;
      const schema = state.schema;

      let listItemDepth = -1;
      let listDepth = -1;
      for (let d = $from.depth; d > 0; d--) {
        const node = $from.node(d);
        if (node.type.name === "list_item") listItemDepth = d;
        if (node.type.name === "bullet_list" || node.type.name === "ordered_list") {
          listDepth = d;
          break;
        }
      }

      if (type === "task") {
        if (listItemDepth > 0) {
          const listItem = $from.node(listItemDepth);
          const pos = $from.before(listItemDepth);
          view.dispatch(
            state.tr.setNodeMarkup(pos, undefined, {
              ...listItem.attrs,
              checked: listItem.attrs.checked != null ? null : false,
            }),
          );
        } else {
          run(wrapInBulletListCommand.key);
          setTimeout(() => {
            const newState = view.state;
            const new$from = newState.selection.$from;
            for (let d = new$from.depth; d > 0; d--) {
              if (new$from.node(d).type.name === "list_item") {
                view.dispatch(
                  newState.tr.setNodeMarkup(new$from.before(d), undefined, {
                    ...new$from.node(d).attrs,
                    checked: false,
                  }),
                );
                break;
              }
            }
          }, 0);
        }
      } else if (listDepth > 0) {
        const listNode = $from.node(listDepth);
        const targetType = type === "bullet" ? schema.nodes.bullet_list : schema.nodes.ordered_list;
        const wantedType = type === "bullet" ? "bullet_list" : "ordered_list";
        if (listNode.type.name === wantedType) {
          lift(state, view.dispatch);
        } else {
          view.dispatch(state.tr.setNodeMarkup($from.before(listDepth), targetType, listNode.attrs));
        }
      } else {
        run(type === "bullet" ? wrapInBulletListCommand.key : wrapInOrderedListCommand.key);
      }
    });
  };

  const toggleBlock = (blockName: string, wrapCommand: Parameters<typeof callCommand>[0]) => {
    withView((view, state) => {
      const { $from } = state.selection;
      let insideBlock = false;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === blockName) {
          insideBlock = true;
          lift(state, view.dispatch);
          break;
        }
      }
      if (!insideBlock) run(wrapCommand);
    });
  };

  // Toggle the selected block(s) between a code block and body text.
  // `setBlockType` (what both commands use under the hood) applies across the
  // whole selection, so every paragraph the selection touches is converted;
  // the caret's own block decides the direction.
  const codeBlock = () => {
    withView((_view, state) => {
      const { $from } = state.selection;
      let inCodeBlock = false;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === "code_block") {
          inCodeBlock = true;
          break;
        }
      }
      run(inCodeBlock ? turnIntoTextCommand.key : createCodeBlockCommand.key);
    });
  };

  // Apply a highlight colour to the selection, replacing any existing one.
  // Needs a non-empty selection (nothing to paint on an empty caret).
  const setHighlight = (color: string) => {
    withView((view, state) => {
      const type = state.schema.marks.highlight;
      if (!type) return;
      const { from, to } = state.selection;
      if (from === to) return;
      view.dispatch(state.tr.removeMark(from, to, type).addMark(from, to, type.create({ color })));
    });
  };

  const clearHighlight = () => {
    withView((view, state) => {
      const type = state.schema.marks.highlight;
      if (!type) return;
      const { from, to } = state.selection;
      if (from === to) return;
      view.dispatch(state.tr.removeMark(from, to, type));
    });
  };

  const toggleLink = () => {
    withView((view, state) => {
      const { from, to } = state.selection;
      const linkType = state.schema.marks.link;
      if (!linkType) return;
      let hasLink = false;
      state.doc.nodesBetween(from, to, (node) => {
        if (node.marks.some((m) => m.type === linkType)) hasLink = true;
      });
      if (hasLink) {
        view.dispatch(state.tr.removeMark(from, to, linkType));
      } else {
        void Promise.resolve(opts.askUrl("Enter URL:")).then((url) => {
          if (url) run(toggleLinkCommand.key, { href: url });
        });
      }
    });
  };

  const listItemsIn = (state: EditorState): { pos: number; checked: unknown }[] => {
    const out: { pos: number; checked: unknown }[] = [];
    const { from, to, $from } = state.selection;
    // The caret's own item counts even when the selection is empty.
    const lo = Math.min(from, $from.start($from.depth));
    state.doc.nodesBetween(lo, Math.max(to, from), (node, pos) => {
      if (node.type.name === "list_item") out.push({ pos, checked: node.attrs.checked });
      return true;
    });
    // Only items whose own first line is in the selection (not every ancestor).
    return out.filter((it) => {
      const node = state.doc.nodeAt(it.pos);
      if (!node) return false;
      const end = it.pos + 1 + (node.firstChild?.nodeSize ?? 0);
      return end >= from && it.pos <= Math.max(to, from);
    });
  };

  const checklist = () => {
    withView((view, state) => {
      const items = listItemsIn(state);
      if (items.length === 0) {
        // Plain lines: make them a list first, then tick-boxes.
        run(wrapInBulletListCommand.key);
        setTimeout(() => {
          const s2 = view.state;
          let tr = s2.tr;
          for (const it of listItemsIn(s2)) {
            const node = tr.doc.nodeAt(it.pos);
            if (node) tr = tr.setNodeMarkup(it.pos, undefined, { ...node.attrs, checked: false });
          }
          if (tr.docChanged) view.dispatch(tr);
        }, 0);
        return;
      }
      const allTasks = items.every((it) => it.checked != null);
      let tr = state.tr;
      for (const it of items) {
        const node = tr.doc.nodeAt(it.pos);
        if (!node) continue;
        if (allTasks) tr = tr.setNodeMarkup(it.pos, undefined, { ...node.attrs, checked: null });
        else if (node.attrs.checked == null) tr = tr.setNodeMarkup(it.pos, undefined, { ...node.attrs, checked: false });
      }
      if (tr.docChanged) view.dispatch(tr);
    });
  };

  return {
    lineBreak: () => run(insertHardbreakCommand.key),
    checklist,
    bold: () => run(toggleStrongCommand.key),
    italic: () => run(toggleEmphasisCommand.key),
    strike: () => run(toggleStrikethroughCommand.key),
    code: () => run(toggleInlineCodeCommand.key),
    toggleLink,
    paragraph: () => run(turnIntoTextCommand.key),
    heading,
    list,
    indent,
    outdent,
    blockquote: () => toggleBlock("blockquote", wrapInBlockquoteCommand.key),
    codeBlock,
    highlight: setHighlight,
    clearHighlight,
    table: () => run(insertTableCommand.key),
    image,
    hr: () => run(insertHrCommand.key),
  };
}
