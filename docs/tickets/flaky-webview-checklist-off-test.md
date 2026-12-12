# Flaky editor test: "checklist off: tasks become plain lines, not bullets"

- **Status:** fixed 2026-12-12 (the suggested fix below: the caret is set directly with the spec's `caretAt` helper, which focuses the editor, sets a Range and waits for the selectionchange ProseMirror reads, then checks the caret; 10 of 10 stressed runs of both tests and 5 full-spec runs in a row clean). Found 2026-12-12 while testing app 0.5.7.
- **Severity:** low (test only). The behaviour under test works; the test's
  caret setup is unreliable. While it flakes, it can hide a real regression in
  turning a checklist off.
- **Area:** `packages/editor-web/test/webview.spec.ts`, test
  `checklist off: tasks become plain lines, not bullets` (run with
  `npm run test:editor-webview`, Chromium "Pixel 7" project).
- **Not caused by 0.5.7:** it fails as often on the code before the 0.5.7
  editor changes (stashed, rebuilt bundle): 3 of 6 runs of this test and
  "8: the line-break button…" together failed on the old code.
- Seen with `flaky-webview-line-break-button-test.md`: same cause, often
  failing in the same run.

## What is seen

Fails some of the time, alone or in the full spec (3 of 4 full runs on
2026-12-12):

```
Expected: "- [ ] one\n\ntwo"
Received: "one\n\n- [ ] two"
```

The command turned the checklist off on the **first** item, not the second:
the caret was in "one" when the `checklist` command arrived.

## Likely cause

The same as the fixed Gboard Shift+Enter flake
(`flaky-webview-gboard-shift-enter-test.md`): the test places the caret with
`page.click(".ProseMirror li >> nth=1")` then `page.keyboard.press("End")`,
right after loading the note. The selection after the click is set
asynchronously (selectionchange after mousedown), and the command can arrive
before it lands, while the selection is still ProseMirror's default (the
start of the doc).

## Suggested fix

Set the caret explicitly, as the newer tests do (`caretInItem(page, 1, 3)` in
the same spec), and check `getSelection().anchorNode.textContent === "two"`
before sending the command, so a setup problem fails with a clear message.
Confirm with `--repeat-each=20`.
