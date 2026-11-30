# Editor go/no-go: Android + Gboard (PLAN.md §2, milestone b)

The gate decides whether the WebView editor (the web's Milkdown) is good enough on Android to keep building on. **Rule (Q4):** if a ❌ below can't be fixed within a week, the editor decision reopens.

Run it on the dev build (not Expo Go), Gboard as the keyboard, in **light and dark** mode. Record each line ✅ / ❌ with a note. A ❌ in sections A–D is a blocker; E and F are bugs to fix but don't fail the gate on their own.

**Setup**
- Phone: Settings › System › Keyboard: Gboard is the default. In Gboard settings: Text correction › Auto-correction **on**, Show suggestion strip **on**, Glide typing **on**; Voice typing **on**.
- Note your phone model, Android version, Gboard version (Gboard settings › About) and Android System WebView version (Settings › Apps › Android System WebView). Put them at the top of your results.
- Make a long note on the web first and let it sync to the phone: paste ~3 screens of text including `#`/`##` headings, a bulleted list with a nested level, a numbered list, a task list (some ticked), a quote, a code block and a table. Call it **Gate note**.

## A. Keyboard and scrolling

| # | Do | Expect |
|---|---|---|
| A1 | Open Gate note. Tap a line near the **bottom** of the screen | Keyboard opens; the caret line ends up **above the formatting bar**, not under it or the keyboard |
| A2 | Watch the moment the keyboard opens (A1, then again tapping near the top) | No jump of the whole screen; the header (menu, title, pin) stays put; only the note area shrinks |
| A3 | With the keyboard open, scroll the note up and down | Only the note scrolls. The header and the formatting bar don't move. No rubber-band of the whole page |
| A4 | Type continuously at the very end of the note, past the bottom of the screen | The caret stays visible as new lines are added |
| A5 | Tap the hide-keyboard button at the right of the bar | Keyboard and bar go away; tapping the text brings both back |
| A6 | Android back button with the keyboard open | Keyboard closes (doesn't leave the note or open the drawer) |

## B. Typing with Gboard

| # | Do | Expect |
|---|---|---|
| B1 | Type a sentence with a deliberate typo ("teh") and press space | Gboard autocorrects to "the"; the corrected word appears once, no doubled or lost letters |
| B2 | Type half a word and tap a suggestion in the strip | The word is replaced by the suggestion, once |
| B3 | Undo an autocorrect: Backspace right after it (Gboard offers the original) and pick it | The original word comes back |
| B4 | Glide-type (swipe) three words | Words appear with spaces, nothing duplicated |
| B5 | Voice typing (mic on Gboard): dictate two sentences | Text appears at the caret, punctuation as spoken; keeps the caret after it |
| B6 | Start a new paragraph | First letter is capitalised automatically |
| B7 | Insert an emoji from Gboard | One emoji appears; Backspace removes it in one press |
| B8 | Swipe left from Backspace (Gboard's delete-words gesture) | Deletes whole words, the note doesn't freeze |
| B9 | Slide your finger along the space bar (Gboard cursor control) | The caret moves through the text |
| B10 | Type fast for 30 seconds in the middle of a paragraph | No lag building up, no letters out of order |

## C. Lists, headings, Backspace

| # | Do | Expect |
|---|---|---|
| C1 | On an empty line type `- ` | It becomes a bullet |
| C2 | Press Backspace straight after C1 | Reverts to the literal `- ` (as on the web) |
| C3 | In a bullet list, type an item, Enter, type another | New bullet each time |
| C4 | On an empty bullet press Enter | The list ends; you're in a normal paragraph |
| C5 | At the **start** of a bullet item's text press Backspace | The item joins the previous one (or leaves the list); no text lost, no caret jump to elsewhere |
| C6 | At the start of a heading press Backspace | Heading merges into the line above; caret in the right place |
| C7 | Type `# ` then a word; `## ` then a word | Heading 1 / heading 2 |
| C8 | Type `1. ` | A numbered list |
| C9 | Tap a task item's checkbox (left of the text) | It ticks / unticks; the text doesn't change |
| C10 | Press Enter in the middle of a word in a list item | Splits into two items at the caret |
| C11 | Composition across a node boundary: in a bullet, type a word and, while Gboard still underlines it (composing), press Backspace repeatedly into the previous item | No duplicated or vanished characters; ends in a sensible state |

## D. Selection and menus

| # | Do | Expect |
|---|---|---|
| D1 | Long-press a word | Word selected with Android's handles and the Cut/Copy/Paste/Select all menu |
| D2 | Drag the handles across a paragraph boundary | Selection follows smoothly |
| D3 | Copy, then paste somewhere else in the note | Pasted once at the caret |
| D4 | Paste Markdown text copied from another app (e.g. `## Title` and `- item`) | It becomes a heading and a bullet, not literal `##` |
| D5 | Select a word and tap **B** in the bar | Bold; the **B** button lights up while the caret is in it |
| D6 | Try every bar button once (undo, redo, B, I, S, H1–H3, lists, task, outdent/indent, quote, code, link) | Each does what it says; Undo undoes it |
| D7 | Link: select a word, tap the link button, enter a URL | The word becomes a link; tapping a link while editing doesn't navigate away |

## E. Looks

| # | Do | Expect |
|---|---|---|
| E1 | Open the app from cold and open Gate note; switch notes a few times | **No white flash** at any point, in light and in dark mode |
| E2 | Compare Gate note with the web side by side | Same serif body font (Newsreader), same heading sizes, list markers, task boxes, quote bar, code style |
| E3 | Switch the phone between light and dark | The editor follows with the rest of the app |

## F. Saving (the reasons the editor is in a WebView)

| # | Do | Expect |
|---|---|---|
| F1 | Open a note that has content, **don't type**, wait 10 s, go back to the list | The web doesn't show it as edited "just now"; its version doesn't change |
| F2 | Type a sentence, then **immediately** press Home (app to background) | Within seconds the text is on the web |
| F3 | Type a word and within a second swipe the app away from Recents (kill it) | Reopen: the word is there (SQLite write-ahead); it reaches the web after reopening |
| F4 | Airplane mode on, edit, airplane off | The cloud icon by the title clears on its own; the web gets the text |
| F5 | Edit the same note on the web while it's open (not typing) on the phone | Within ~12 s the phone shows the web's text |

**Verdict:** gate passes if A–D are all ✅. Send me the ❌ lines with your notes (and a screen recording for anything in A or C if you can: Settings › Developer options isn't needed, use the quick-settings Screen record).
