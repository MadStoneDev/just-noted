# Flaky editor test: "12: Gboard's Shift+Enter … in a paragraph and a bullet"

- **Status:** fixed 2026-12-05 (the suggested fix below: the caret is set with a Range at the end of the line and its offset checked before the beforeinput; 300+ stressed runs clean). The same pass fixed the Ctrl+Enter test, which looked for the short-lived tick-animation class after the fact, and the bridge-version test, which still expected version 4.
- Found 2026-12-01 while adding the list/task key tests.
- **Severity:** low (test only). The behaviour under test works; the test's
  caret setup is unreliable. It does hide real regressions in soft breaks
  inside bullets while it flakes.
- **Area:** `packages/editor-web/test/webview.spec.ts`, test
  `12: Gboard's Shift+Enter (beforeinput insertLineBreak) is a soft break in a
  paragraph and a bullet` (run with `npm run test:editor-webview`, Chromium
  "Pixel 7" project).

## What is seen

Fails intermittently: 2 of 3 runs on the code before the list-key changes
(stashed, rebuilt bundle), 1 of 6 runs after. Always the second case (the
bullet, `- one`), never the paragraph case:

```
Expected pattern: /^- one(\\| {2})\n {2}two$/
Received string:  "- \\
  twoone"
```

The soft break and "two" landed at the START of "one": the caret was at
offset 0, not the end of the line, when the `insertLineBreak` beforeinput was
dispatched.

## Likely cause

The test places the caret with `page.click(".ProseMirror")` then
`page.keyboard.press("End")`, right after loading a second note into the same
WebView. In the mobile emulation the click lands at the centre of the editor
box, which for a one-line bullet note is in empty space/the list's left area,
and the caret is placed asynchronously (selection change after mousedown).
When that settles after the `End` keypress, the caret ends up at the start of
the line. The paragraph case (first note) doesn't hit it.

Not caused by the list-key changes: the failure reproduces on the original
code, and that change doesn't touch Shift+Enter / `softBreak`.

## Suggested fix

Set the caret explicitly instead of click + End, as the newer tests do
(`caretInItem` in the same spec): a DOM Range collapsed at the end of the
`li > p` / `p` text, then `page.focus(".ProseMirror")`. Optionally assert the
caret position (`window.getSelection().anchorOffset`) before dispatching the
beforeinput, so a setup problem fails with a clear message instead of a wrong
document. Then confirm with `--repeat-each=20`.
