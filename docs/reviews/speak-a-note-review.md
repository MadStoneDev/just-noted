# Speak a note review

Reviewed `6ecc072..4ff3129` on `prelaunch/playwright-and-b7`, all three commits since the common ancestor with main. Line numbers refer to the reviewed tip. Mobile paths below start at `apps/mobile/src/`. Native dependency references use the pinned `expo-speech-recognition@58.2.0`.

## High

### 1. “Nothing is uploaded” includes text that can go to other people

`speak/speak-sheet.tsx:248–252`, `app/index.tsx:113–118`, `sync/notes-provider.tsx:489–498`, `sync/engine.ts:461,488–510`, `packages/editor-web/src/yjs-provider.ts:84–88`

The visible and accessibility labels promise nothing leaves the phone. Stop and the five-minute auto-save both commit the transcript. Account notes sync through the notes API, including after offline use. Live notes broadcast edits to peers through Supabase Realtime immediately. Even a failed insertion into a device-only note can create an account note when signed in. No separate audio or interim transcript upload was evident.

**Suggested fix** Say “Audio stays on this phone” and identify who receives the saved text before listening. Explain auto-save for shared notes. Preserve the source note’s storage location on fallback, or ask before moving local words into an account.

### 2. A missing start event can leave the microphone running after close

`speak/speak-session.ts:148–151,164–166,262–274,281–293`, Android `ExpoSpeechService.kt:168–187,421–426,597–603`

The eight-second watchdog calls `ended()`, which marks native recognition idle without aborting it. Android continuous mode can start its recorder before the ready callback that emits `start`. Closing during the retry delay or exhausting the retries skips abort. The five-minute ticker also waits for that callback. With a fake recogniser that never replied, advancing all timeouts and cancelling produced four starts, zero aborts and one unsubscribe. Actual microphone persistence depends on the native service.

**Suggested fix** Abort each timed-out attempt before marking it idle. Invalidate late callbacks and test both cancellation during backoff and final timeout with an active fake recorder.

### 3. Preparation can start listening after the app enters the background

`speak/speak-sheet.tsx:83–108,130–136,152–158`

While permissions or locale discovery are pending, the session ref is empty. The background handler has nothing to pause and leaves the attempt valid. A late success can call start while the sheet is offscreen. A completed model download can also restart preparation. Whether recording succeeds depends on the OS.

**Suggested fix** Invalidate pending work on background, check foreground state before starting and require an explicit resume after interruption. Test with a delayed permission or locale result.

## Medium

### 4. A model download can crash Android if the service disappears

`speak/recogniser.ts:33–35,67–73`, Android `ExpoSpeechRecognitionModule.kt:274–295`

Phones lacking the service at first check are rejected safely. If the service becomes unavailable while the download prompt is open, the dependency creates a recogniser inside an unguarded main-thread runnable. [Android documents an exception when unavailable](https://developer.android.com/reference/android/speech/SpeechRecognizer#createOnDeviceSpeechRecognizer(android.content.Context)). The JavaScript catch cannot intercept this native exception. On API 33 the promise even resolves before the runnable executes.

**Suggested fix** Recheck availability on download and patch or upgrade the native module to catch creation failures inside the runnable, reject the request and show the unsupported state.

### 5. Switching off leaves open sheets able to start or resume

`speak/speak-switch.ts:14–35`, `app/index.tsx:102–104,152`, `editor/note-editor.tsx:810,818–828`, `apps/mobile/app.json:54–68`

A production config refresh returning false hides the buttons. The two sheets still depend on their own visibility state. Return from Settings after disabling the switch and the sheet can still retry permissions or resume. The shared iOS chat microphone prompt also mentions speaking notes even when disabled. Offline caching and dev/local overrides are documented separately.

**Suggested fix** On disable, invalidate preparation, stop capture and retain pending words for recovery without offering Resume. Clear both visibility states. Use feature-neutral wording for the shared microphone permission.

### 6. Mid-session denial with words loses the Settings recovery path

`speak/speak-session.ts:127–133,254–256,296–305`, `speak/speak-sheet.tsx:131–134,173–176,227–229`

Initial denial shows Settings. After any text, denial or disabled dictation becomes a generic microphone pause. Stop still saves the words, but Resume starts native recognition directly without checking permission again. The Settings handler only handles a problem state. A repeated denial can leave the user cycling through Resume.

**Suggested fix** Preserve the denial reason alongside the paused transcript. Offer Settings and Stop, recheck grants before resuming the same session and retain its elapsed time. Test revocation after an interim result.

### 7. A delayed bridge reply can duplicate a transcript

`editor/note-editor.tsx:372–382`, `packages/editor-web/src/webview/main.ts:604–617,966–969`

After five seconds the app treats an unknown insertion result as failure and saves a new note. The queued command remains valid. A stalled WebView can then insert the same words into the original shared note after the user was told insertion failed. Undo in that note cannot remove the fallback copy.

**Suggested fix** Distinguish rejection from timeout. Track request IDs through completion and reconcile pending requests with the editor before creating a fallback. Test a delayed dispatch and a delayed acknowledgement separately.

### 8. Android model requests can retain native resources

`speak/recogniser.ts:41,69`, Android `ExpoSpeechRecognitionModule.kt:276–285,292–329,436–438`

The API 33 download path and API 34+ scheduled callback omit recogniser destruction. Locale checks and downloads also allocate individual single-thread executors without explicit shutdown. The sheet’s JavaScript cleanup cannot release those resources.

**Suggested fix** Patch or upgrade the dependency to release temporary recognisers on every terminal path and use a shared executor or shut each one down. Check service connections and thread counts across repeated opens and downloads.

## Low

### 9. Changing the phone clock changes the recording allowance

`speak/speak-session.ts:96,198–201,326–337`

The timer uses wall time. Moving the clock back while listening can extend capture past five minutes. Moving it forward can save prematurely.

**Suggested fix** Use a monotonic elapsed-time source. Test clock jumps across pause and restart while keeping the 4:30 warning and single 5:00 completion.

### 10. Delayed iOS cleanup can interrupt a new recording

`speak/speak-sheet.tsx:114–123`, `speak/recogniser.ts:109–116`

The untracked 400 ms callback deactivates the shared audio session and disables recording even if another sheet or chat recorder has since acquired it.

**Suggested fix** Tie audio release to the recording owner and skip stale callbacks after a new acquisition. Test immediate reopen and switching to chat recording.

## Verification and limits

- 54 targeted Vitest checks passed across speech rules, sessions, privacy, insertion and the server switch. Five Chromium Playwright checks passed against the existing editor build, including a two-peer Yjs edit with undo and redo, insertion after blur, separate typing history and read-only rejection.
- The normal close path clears session timers and subscriptions and removes the AppState listener. I found no routine JavaScript listener leak. The adapter requires on-device recognition and guards unsupported Android devices. The inspected native paths showed no cloud fallback or audio file persistence.
- No physical phone tests or network captures were performed. Native lifecycle and crash risks are based on source inspection. Privacy tests scan source strings and do not cover downstream sync.
