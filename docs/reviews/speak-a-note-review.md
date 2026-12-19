# Speak a note review

Reviewed `6ecc072..4ff3129` on `prelaunch/playwright-and-b7`, all three commits since the common ancestor with main. Line numbers refer to the reviewed tip. Mobile paths below start at `apps/mobile/src/`. Native dependency references use the pinned `expo-speech-recognition@58.2.0`.

## High

### 1. “Nothing is uploaded” includes text that can go to other people

`speak/speak-sheet.tsx:248–252`, `app/index.tsx:113–118`, `sync/notes-provider.tsx:489–498`, `sync/engine.ts:461,488–510`, `packages/editor-web/src/yjs-provider.ts:84–88`

The visible and accessibility labels promise nothing leaves the phone. Stop and the five-minute auto-save both commit the transcript. Account notes sync through the notes API, including after offline use. Live notes broadcast edits to peers through Supabase Realtime immediately. Even a failed insertion into a device-only note can create an account note when signed in. No separate audio or interim transcript upload was evident.

**Suggested fix** Say “Audio stays on this phone” and identify who receives the saved text before listening. Explain auto-save for shared notes. Preserve the source note’s storage location on fallback, or ask before moving local words into an account.

**Fixed:** The sheet now says “Audio stays on this phone”, seen and read out, with a line under it saying where the words go: only this phone, your account, or the people in this note, when you tap Stop or after 5 minutes. In a shared note nothing listens until Start is tapped under that line, and a note that becomes shared while the sheet is open pauses. Words that can't go in are kept in the source note's storage: a phone-only note's stay on the phone, and an account's go only to that same account (signed out or switched meanwhile: the phone). Tests in `speak-rules.test.ts`, `speak-run.test.ts` and `speak-privacy.test.ts`.

### 2. A missing start event can leave the microphone running after close

`speak/speak-session.ts:148–151,164–166,262–274,281–293`, Android `ExpoSpeechService.kt:168–187,421–426,597–603`

The eight-second watchdog calls `ended()`, which marks native recognition idle without aborting it. Android continuous mode can start its recorder before the ready callback that emits `start`. Closing during the retry delay or exhausting the retries skips abort. The five-minute ticker also waits for that callback. With a fake recogniser that never replied, advancing all timeouts and cancelling produced four starts, zero aborts and one unsubscribe. Actual microphone persistence depends on the native service.

**Suggested fix** Abort each timed-out attempt before marking it idle. Invalidate late callbacks and test both cancellation during backoff and final timeout with an active fake recorder.

**Fixed:** Each timed-out attempt is aborted before the next, its late callbacks are ignored until its end (or 2.5 s), and closing a session always aborts, at whatever moment. `speak-session.test.ts` uses a recogniser that never replies but has its microphone on: cancel at nine points of the retries, and the final timeout.

### 3. Preparation can start listening after the app enters the background

`speak/speak-sheet.tsx:83–108,130–136,152–158`

While permissions or locale discovery are pending, the session ref is empty. The background handler has nothing to pause and leaves the attempt valid. A late success can call start while the sheet is offscreen. A completed model download can also restart preparation. Whether recording succeeds depends on the OS.

**Suggested fix** Invalidate pending work on background, check foreground state before starting and require an explicit resume after interruption. Test with a delayed permission or locale result.

**Fixed:** The new `speak/speak-run.ts` drops preparation when the app leaves the screen, checks it's in front right before every start, and waits for a tap after an interruption, a finished download included. Leaving also aborts the recogniser at once instead of asking it to stop. Only the system's permission dialog, which Android reports as leaving, goes on by itself, if the app is in front within 1.5 s of the answer. Tests with delayed permission, locale and download answers in `speak-run.test.ts`.

## Medium

### 4. A model download can crash Android if the service disappears

`speak/recogniser.ts:33–35,67–73`, Android `ExpoSpeechRecognitionModule.kt:274–295`

Phones lacking the service at first check are rejected safely. If the service becomes unavailable while the download prompt is open, the dependency creates a recogniser inside an unguarded main-thread runnable. [Android documents an exception when unavailable](https://developer.android.com/reference/android/speech/SpeechRecognizer#createOnDeviceSpeechRecognizer(android.content.Context)). The JavaScript catch cannot intercept this native exception. On API 33 the promise even resolves before the runnable executes.

**Suggested fix** Recheck availability on download and patch or upgrade the native module to catch creation failures inside the runnable, reject the request and show the unsupported state.

**Fixed:** 58.2.0 is the newest release, so it's patched (`apps/mobile/patches`, patch-package). A recogniser that can't be created now rejects the request instead of crashing, on API 33 the promise resolves only after the request was made, and the app checks the service before and after and shows the unsupported message. A language check that gets no answer in 10 s is rejected too. Checked on an API 35 emulator: with both recognition services disabled the requests came back and the app stayed up. That Android still called the service available, so the exception itself is covered by source review only.

### 5. Switching off leaves open sheets able to start or resume

`speak/speak-switch.ts:14–35`, `app/index.tsx:102–104,152`, `editor/note-editor.tsx:810,818–828`, `apps/mobile/app.json:54–68`

A production config refresh returning false hides the buttons. The two sheets still depend on their own visibility state. Return from Settings after disabling the switch and the sheet can still retry permissions or resume. The shared iOS chat microphone prompt also mentions speaking notes even when disabled. Offline caching and dev/local overrides are documented separately.

**Suggested fix** On disable, invalidate preparation, stop capture and retain pending words for recovery without offering Resume. Clear both visibility states. Use feature-neutral wording for the shared microphone permission.

**Fixed:** Switching off invalidates preparation, stops the microphone and takes Resume away. Words already said stay to be saved or discarded; with none, the sheet closes, which clears both visibility states. The shared iOS microphone prompt no longer mentions speaking notes: “JustNoted uses the microphone only when you choose to record or speak, such as a voice message in a note's chat.” Tests in `speak-run.test.ts` and `speak-privacy.test.ts`.

### 6. Mid-session denial with words loses the Settings recovery path

`speak/speak-session.ts:127–133,254–256,296–305`, `speak/speak-sheet.tsx:131–134,173–176,227–229`

Initial denial shows Settings. After any text, denial or disabled dictation becomes a generic microphone pause. Stop still saves the words, but Resume starts native recognition directly without checking permission again. The Settings handler only handles a problem state. A repeated denial can leave the user cycling through Resume.

**Suggested fix** Preserve the denial reason alongside the paused transcript. Offer Settings and Stop, recheck grants before resuming the same session and retain its elapsed time. Test revocation after an interim result.

**Fixed:** The pause keeps its reason. Denied: Settings is offered beside Stop; back with it allowed, Resume carries on the same session with its words and elapsed time. Every Resume checks the permission first. Dictation off has its own line. Tests in both session and run suites.

### 7. A delayed bridge reply can duplicate a transcript

`editor/note-editor.tsx:372–382`, `packages/editor-web/src/webview/main.ts:604–617,966–969`

After five seconds the app treats an unknown insertion result as failure and saves a new note. The queued command remains valid. A stalled WebView can then insert the same words into the original shared note after the user was told insertion failed. Undo in that note cannot remove the fallback copy.

**Suggested fix** Distinguish rejection from timeout. Track request IDs through completion and reconcile pending requests with the editor before creating a fallback. Test a delayed dispatch and a delayed acknowledgement separately.

**Fixed:** New `editor/spoken-insert.ts`: no answer in 5 s now asks the editor what became of the request (`cancelInsert`, bridge 9), which settles it for good: done, or never to be done. A page still silent 10 s later is replaced, and the note's text is checked, before a copy is made. Tests for a delayed dispatch, a delayed answer, a lost request and a dead page, and in the real editor bundle (`webview.spec.ts`).

### 8. Android model requests can retain native resources

`speak/recogniser.ts:41,69`, Android `ExpoSpeechRecognitionModule.kt:276–285,292–329,436–438`

The API 33 download path and API 34+ scheduled callback omit recogniser destruction. Locale checks and downloads also allocate individual single-thread executors without explicit shutdown. The sheet’s JavaScript cleanup cannot release those resources.

**Suggested fix** Patch or upgrade the dependency to release temporary recognisers on every terminal path and use a shared executor or shut each one down. Check service connections and thread counts across repeated opens and downloads.

**Fixed:** In the same patch: temporary recognisers are released on every way out (success, scheduled, error, failure, module destroyed, and no answer: 10 s for languages, 60 s without news for a download), and their callbacks use the main thread's executor, so there are no threads to shut down. On the emulator, 40 language checks and 3 downloads the service never answered left no service connections and no extra threads. `speak-privacy.test.ts` checks the patch is installed.

## Low

### 9. Changing the phone clock changes the recording allowance

`speak/speak-session.ts:96,198–201,326–337`

The timer uses wall time. Moving the clock back while listening can extend capture past five minutes. Moving it forward can save prematurely.

**Suggested fix** Use a monotonic elapsed-time source. Test clock jumps across pause and restart while keeping the 4:30 warning and single 5:00 completion.

**Fixed:** The timer uses `performance.now()`, which only goes forward. Tests jump the clock an hour each way across a pause and a restart, and check the 4:30 warning and a single 5:00 finish.

### 10. Delayed iOS cleanup can interrupt a new recording

`speak/speak-sheet.tsx:114–123`, `speak/recogniser.ts:109–116`

The untracked 400 ms callback deactivates the shared audio session and disables recording even if another sheet or chat recorder has since acquired it.

**Suggested fix** Tie audio release to the recording owner and skip stale callbacks after a new acquisition. Test immediate reopen and switching to chat recording.

**Fixed:** New `speak/audio-lease.ts`: each sheet and each chat recording claims the audio session, and a late release is skipped once someone else has claimed it. Tests for an immediate reopen and a new owner in `audio-lease.test.ts`.

## Verification and limits

- 54 targeted Vitest checks passed across speech rules, sessions, privacy, insertion and the server switch. Five Chromium Playwright checks passed against the existing editor build, including a two-peer Yjs edit with undo and redo, insertion after blur, separate typing history and read-only rejection.
- The normal close path clears session timers and subscriptions and removes the AppState listener. I found no routine JavaScript listener leak. The adapter requires on-device recognition and guards unsupported Android devices. The inspected native paths showed no cloud fallback or audio file persistence.
- No physical phone tests or network captures were performed. Native lifecycle and crash risks are based on source inspection. Privacy tests scan source strings and do not cover downstream sync.

## Changes in 0.5.17, after the first iPhone test

Richard tried 0.5.16 on an iPhone. Everything below stays behind `SPEAK_NOTE`.

**Placement.** The floating microphone on the notes panel is gone. The new-note microphone is in the rail, next to New note (`navigation/rail.tsx`). `speak-placement.test.ts` holds it there.

**The microphone missing from an open note.** It shared the formatting bar's one condition, that the note's *text* has the focus. The title is in the same page and reports its focus separately, so with the cursor in the title the keyboard was up with no bar and no microphone. With the keyboard down there's no bar either, and that stays. The bar now shows for the title too, with formatting resting, and the words go into the text. Two weak spots nearby were fixed: typing now always brings the bar back if a blur was reported with no focus after it, and the caret is read from the page before the editor lets go of it. WebKit reports a moved caret over 100 ms late, so a quick tap on the microphone could have put the words at the end. Specs in `webview.spec.ts`, run in Chromium and WebKit. Which of these Richard met isn't known; the title is the one that reproduces every time.

**One sentence, twice.** A repeated final was dropped only if it was letter for letter the same, came with no guess in between, and no restart had happened. Six other ways for a recogniser to repeat a stretch each doubled it in a test against the 0.5.16 code: a final with other punctuation, the same words as a guess (with or without a final), a final after a restart or pause, a guess kept at a restart and then its final, and a version with the last stretch still in front. All now replace the first copy. Results arriving between runs are ignored. Someone really repeating a sentence still gets it twice, because their guess grows word by word. Remaining limits: a repeat of one or two words that comes as a guess is kept, and so is a sentence really said twice that the phone reports only once, whole. Which shape the iPhone sent wasn't recorded.

**Engine.** 0.5.16 used `SFSpeechRecognizer`, on-device only, on every iOS. iOS 26+ now uses SpeechAnalyzer with SpeechTranscriber where the phone has it and its language model; otherwise the old one is the fallback, also part-way through if the new one fails. SpeechTranscriber runs only on the phone; its model may be downloaded from Apple once. It gives the audio range of each result, so repeats are told apart exactly. Language: the phone's, else English (Australia). Falling back to American English used to be silent; the sheet now says so.

**Not checked on a device:** the Swift module was type-checked against stubs of Apple's published declarations and then compiled by the EAS build. Listening, accuracy and the model download need an iPhone (PLAN.md §6, checks 0 and 1).
