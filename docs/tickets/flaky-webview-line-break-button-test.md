# Flaky editor test: "8: the line-break button inserts the same soft break"

- **Status:** fixed 2026-12-12 (the suggested fix below: the caret is set directly with the spec's `caretAt` helper, which focuses the editor, sets a Range and waits for the selectionchange ProseMirror reads, then checks the caret; 10 of 10 stressed runs of both tests and 5 full-spec runs in a row clean). Found 2026-12-12 while testing app 0.5.7.
- **Severity:** low (test only). The behaviour under test works; the test's
  caret setup is unreliable. While it flakes, it can hide a real regression in
  the line-break button.
- **Area:** `packages/editor-web/test/webview.spec.ts`, test
  `8: the line-break button inserts the same soft break` (run with
  `npm run test:editor-webview`, Chromium "Pixel 7" project).
- **Not caused by 0.5.7:** it fails as often on the code before the 0.5.7
  editor changes (stashed, rebuilt bundle).
- Seen with `flaky-webview-checklist-off-test.md`: same cause, often failing
  in the same run.

## What is seen

Mostly in full-spec runs (2 of 4 full runs on 2026-12-12; 0 of 14 runs of the
test alone or with the checklist test, but 1 of 3 earlier the same day):

```
Expected pattern: /^one(\\| {2})\ntwo$/
Received string:  "\\
twoone"
```

The soft break and "two" landed at the **start** of "one": the caret was at
offset 0, not the end of the line, when the `lineBreak` command arrived.

## Likely cause

The same as the fixed Gboard Shift+Enter flake
(`flaky-webview-gboard-shift-enter-test.md`): the caret is placed with
`page.click(".ProseMirror")` then `page.keyboard.press("End")` right after
loading the note. The selection after the click is set asynchronously, and
when it settles after `End` (more likely when the machine is busier, as in a
full run) the caret is left at the start of the line.

## Suggested fix

Set the caret explicitly with a DOM Range collapsed at the end of the
paragraph's text, then `page.focus(".ProseMirror")`, as the Gboard test now
does. Check `getSelection().anchorOffset === 3` before sending the command.
Confirm with `--repeat-each=20` and a few full-spec runs.
