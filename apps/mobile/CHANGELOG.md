# JustNoted app: changelog

What changed in each version of the app (iOS and Android). Minor versions are
milestones, patch versions are fix builds; every build has its own build
number (docs/mobile/PLAN.md, "Versions"). `npm run mobile:version patch|minor`
adds a heading here; each APK build adds its line.

## 0.5.17 (2026-12-19)

- Speak a note: the microphone for a new note is now beside New note in the side rail, and no longer floats over your notes.
- Speak a note: the microphone in the toolbar is there whenever you're editing a note, the title included, and your words go in where the cursor is.
- Speak a note: a sentence is no longer written twice after a pause or when you stop.
- Speak a note on iPhone: uses Apple's newer, more accurate speech recognition on iOS 26 and later, still entirely on the phone. It tells you if it has to listen in a different kind of English from your phone's.
- iOS build 28 (production, EAS) from d9db055, 2026-12-19.
- Uploaded iOS build 28 to TestFlight, 2026-12-19.
- Android build 29 (prod) from d9db055, 2026-12-19: APK and App Bundle.

## 0.5.16 (2026-12-18)

- Speak a note says exactly what stays and what goes: audio stays on this phone, and the sheet tells you where the words are saved. In a shared note it tells you the words will be shared before it listens, and waits for you to start.
- Speak a note: the microphone always turns off when you close the sheet or leave the app, and never starts while the app is in the background.
- Speak a note: words that can't go into a note are kept in the same place as that note (a note kept only on this phone stays on this phone), and never end up in both.
- Speak a note: if microphone access is taken away part-way, you can open Settings and carry on with your words; safer language downloads on Android; a new recording is no longer cut off on iPhone.
- Android build 26 (prod) from 09038fa, 2026-12-18: APK and App Bundle.
- iOS build 27 (production, EAS) from 09038fa, 2026-12-18.
- Uploaded iOS build 27 to TestFlight, 2026-12-18.

## 0.5.15 (2026-12-18)

- Speak a note: tap the round microphone above New note and talk, and your words become a note; or tap the microphone in the formatting bar to add them where the cursor is. Up to 5 minutes at a time, works offline, and your voice never leaves the phone. (Shown once it's switched on for everyone.)
- Undo and Redo work in a note others are editing live: they take back only your own changes.
- Android build 24 (prod) from 0bb9f8f, 2026-12-18: APK and App Bundle.
- iOS build 25 (production, EAS) from 0bb9f8f, 2026-12-18.
- Uploaded iOS build 25 to TestFlight, 2026-12-18.

## 0.5.14 (2026-12-16)

- In-app purchase on iPhone: Get Scribe with App Store prices, Subscribe, Restore purchases and Manage in the App Store; the Plan screen says "billed through the App Store" for Apple subscribers.
- iOS build 22 (production, EAS) from 2e45c8d, 2026-12-16.
- Android build 23 (prod) from 2e45c8d, 2026-12-16: APK and App Bundle.
- Uploaded iOS build 22 to TestFlight, 2026-12-16.

## 0.5.13 (2026-12-16)

- Moving a note to Trash while offline keeps your latest text: an edit or a new note made offline now reaches Trash and comes back on Restore (before, Trash held the old text, or the new note was lost). Also after restarting the app, and for bulk delete.
- Android build 21 (prod) from a8ea11e, 2026-12-16: APK and App Bundle.

## 0.5.12 (2026-12-15)

- First iOS build (TestFlight).
- Voice messages can use the microphone again on Android.
- In-app purchase SDK pinned to RevenueCat 11.1.1: version 12 installs on iOS through Swift Package Manager only, so EAS iOS builds 18 and 19 failed at pod install.
- iOS build 20 (production, EAS) from fd58fb4, 2026-12-15.
- Uploaded iOS build 20 to TestFlight, 2026-12-15.

## 0.5.11 (2026-12-14)

- Notes ending in a list no longer save a stray empty line ("&nbsp;") after it; notes already saved that way are cleaned up when they open. Empty lines typed mid-note are kept.
- iPhone and iPad: Enter at the end of a list item adds a new item (bullets, numbers and tasks), and Enter on an empty item ends the list, as on Android.
- Android build 17 (prod) from 4b80f78, 2026-12-14: APK and App Bundle.

## 0.5.10 (2026-12-14)

- Notes lists: the preview under each title keeps headings, list items and paragraphs apart (separated by a dot) and no longer repeats a note's title when its text starts with it as a heading.
- Android build 16 (prod) from 49421e5, 2026-12-14: APK and App Bundle.

## 0.5.9 (2026-12-14)

- Shared notes: someone else's live cursor sits on the text and no longer opens a gap between lines; a note's owner editing on the website now shows with their avatar and their own name and colour on their cursor.
- Android build 15 (prod) from 204c2ed, 2026-12-14: APK and App Bundle.

## 0.5.8 (2026-12-13)

- Note screen: one action bar at the top. The note's title is large and scrolls with the note (with the shared banner and a "Synced · edited just now" line); once it scrolls away, a small title fades into the bar. Shared notes show a people icon (aqua if you can edit, grey if view-only) that opens the share details. Sync is a small dot (green synced, grey waiting, amber problem) that opens the sync sheet; Pin is in the ··· menu.
- Android build 14 (prod) from 25f60df, 2026-12-13: APK and App Bundle.

## 0.5.7 (2026-12-12)

- Ticking or unticking a task keeps the note exactly where it is (it jumped back to the caret, often near the top), with the keyboard up or put away.
- Shared notes: edits made while a live note reconnects (coming back to the app, a slow connection) are kept and merged with everyone's changes; ticks no longer come undone. Live editing also connects on phones with an older Android System WebView.
- Android build 13 (prod) from 0bd591e, 2026-12-12: APK and App Bundle.

## 0.5.6 (2026-12-12)

- Notebook covers: gradient and colour covers fill the whole card in the notebooks grid (they stopped short of the right and bottom edges).
- Android build 12 (prod) from 130d9f6, 2026-12-12: APK and App Bundle.

## 0.5.5 (2026-12-11)

- Store review build: the review-code sign-in (Settings › Sign in › Have a review code?) and the pen-nib app icon.
- Android build 11 (prod) from 20b0a53, 2026-12-11: APK and App Bundle.

## 0.5.4 (2026-12-11)

- Store reviewers can sign in with a review code (Settings › Sign in › Have a review code?) instead of waiting for an emailed code.
- Android build 10 (prod) from 2dcc305, 2026-12-11: APK and App Bundle.

## 0.5.3 (2026-12-05)

- Sheets and dialogs with a text field (Share, tags, notebooks, chat, link, prompts, roadmap) move up with the keyboard instead of going under it.
- Renaming a shared note shows at once for everyone in it (phone and web), in the title and the notes lists; a collaborator's edit no longer puts back the old title.
- New app icon, adaptive icon and splash screen from the JustNoted brand mark.
- Android APK build 9 (prod) from 5101026, 2026-12-05.

## 0.5.2 (2026-12-05)

- Notebook covers (colours, gradients, photos, your own), word goals, and selecting several notes to move, tag, pin or delete
- Settings › Appearance › When I open JustNoted: reopen my last note, or start fresh. Saved to your account, so the website does the same.
- Swiping right on the "Select a note" screen opens the drawer; its message is centred above the navigation bar.
- Settings › Account › Delete account (with a warning for store subscriptions); a scheduled deletion can be restored by signing in.
- About: Terms of service opens the website's terms; Open-source licences lists every package the app is built with.
- Crash reporting (Sentry) when the build carries a DSN; the Testing menu can send a test error or crash the app.
- The JustNoted icon and splash screen replace Expo's placeholder art.
- Android APK build 8 (prod) from 8448d16, 2026-12-05.

## 0.5.1 (2026-12-05)

- In-app purchase can be tested on Android: this build carries the RevenueCat key (Google Play).
- Manage subscription opens the Play subscription justnoted_scribe.
- Android APK build 6 (prod) from 92b2168, 2026-12-05.
- Android App Bundle build 7 (prod, for Google Play) from 92b2168, 2026-12-05.

## 0.5.0 (2026-12-03)

- Milestone (f): in-app purchase of Scribe (Google Play and the App Store, through RevenueCat), alongside Stripe on the web.
- Settings › Plan: your plan and where it's billed, Manage subscription, Restore purchases, Get Scribe.
- The Scribe screen: monthly or yearly at the store's price, renewal terms. Shown only when the server allows buying and this account doesn't have Scribe from anywhere.
- Scribe bought on the web, in either store or given to you shows everywhere; nobody is offered a second subscription.
- Android APK build 5 (prod) from dcc9927, 2026-12-03.

## 0.4.3 (2026-12-03)

- Google Play upload build: includes the in-app purchase library (RevenueCat), so Play Console allows Scribe subscriptions. In-app purchase stays off until the server switches it on.
- Android App Bundle build 4 (prod, for Google Play) from dbfe367, 2026-12-03.

## 0.4.2 (2026-12-03)

- Settings › About shows the version and build and opens an About screen: privacy policy, terms, support, open-source licences.
- The commit and server moved into the Testing menu (seven taps on the version in About).
- Android APK build 3 (prod) from 08e2c34, 2026-12-03.

## 0.4.1 (2026-12-03)

- Opening a Can edit link adds you to the note's share list as an editor, so you edit live.
- Voice messages recorded on the web play on iPhones.
- Notebook changes refresh your sign-in and try again once, and say plainly when the server can't confirm it.
- When the server rejects every sign-in, the app no longer refreshes its token every few seconds.
- Settings › About shows the version, build and commit.
- Android APK build 2 (prod) from 75527d7, 2026-12-03.

## 0.4.0 (2026-12-03)

Milestone (e): sharing and live collaboration.

- Share a note by email as Can view or Can edit; change roles, remove people, stop sharing.
- Link settings in the Share sheet: anyone with the link can view or edit, password, expiry, hide my name.
- Shared panel: notes shared with you and links you saved, with their owners, your own tags, pin, hide and the web's sorts.
- Edit a shared note live with people on the web or other phones: carets, who's in the note, offline edits merge on reconnect.
- Chat on shared notes: messages, photos, voice messages and quotes of the note.
- Notifications inbox; export a note as PDF or print it.
- Live channels are private when the server says so (owner and the people the note is shared with only).

## 0.3.0 (2026-12-01)

Milestone (d): notebooks, tags, search, version history, roadmap.

- Notebooks with sub-notebooks and private notebooks, a notebooks grid and stats.
- Tags, search, sort and filter sheet matching the web.
- Version history with preview and restore; Trash with the plan's retention.
- The roadmap: the web's four lists, voting and suggesting features when signed in.

## 0.2.0 (2026-12-01)

Milestone (c): offline and conflicts.

- Every change is queued on the phone and sent when there's a connection; nothing is lost offline.
- A note edited in two places at once keeps both: the other text becomes a "conflicted copy".
- Several accounts on one phone, with safe sign-out (unsent changes are never dropped silently).

## 0.1.0 (2026-11-30)

Milestones (a) and (b): the first app.

- Sign in with an emailed code; the notes list as on the web.
- The editor: write and format notes, with a formatting bar on the keyboard.
- Works fully without an account: notes stay on the phone; signing in adds sync and offers to move them into the account.
- Edits save on the phone at once and sync with the web within seconds.
