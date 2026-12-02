# Shared note: a device that is only watching re-saves every incoming edit

- **Status:** open. Found 2026-11-30 while diagnosing the "Not saved" status
  bug (fixed in `4ae7a5b`); deliberately not fixed in that change.
- **Severity:** low to medium. No data is lost, and the extra content writes
  are no-ops on the server. But every watching device turns each remote edit
  into server writes of its own, and shows "Saving…" while its user hasn't
  typed anything. It also adds the watching device's own snapshot to Version
  history.
- **Area:** the owner's editor in live collaboration.
  `src/components/editor/milkdown-editor.tsx` (the `markdownUpdated` listener,
  `onChange`), `src/components/active-note-editor.tsx` (`handleContentChange`
  → `decideEditorChange` → `debouncedSave`, `saveContentNow`, the 5-minute
  `saveVersion`), `src/utils/editor-save-decision.ts`.

## What was seen

Two browser contexts, both signed in as the note's owner, with a shared
(edit) note open on both. Device one types; device two only watches. There was
600 ms of added server-action latency (diagnostic spec, since removed; the
setup is the "two devices + latency" case described below).

For each burst of typing on device one, device two:

1. persisted the doc: `saveCollabDoc` (`app/actions/collabActions.ts`),
2. switched its label to **"Saving…"** (~400 ms after the remote update arrived),
3. ~2 s later (the autosave debounce) sent its own content save: `updateNote`
   with `projection: true` and the same text device one had just saved,
4. on its first save, and then at most every 5 minutes, also sent `saveVersion`
   (`app/actions/versionActions.ts`), which writes a Version history snapshot,
5. went back to "Synced".

Excerpt from device two's log (ms since its page opened):

```
 7588  action→ saveCollabDoc
 8003  STATUS "Saving…"
 9996  action→ updateNote ["…","Shared with B … x0 x1\n",0,"",{"baseVersion":1,"projection":true}]
10676  action→ saveVersion ["…","collab cf8038","Shared with B … x0 x1\n","markdown"]
10677  ←200 updateNote {"success":true,"version":2}
10702  STATUS "Synced"
11847  action→ saveCollabDoc
12252  STATUS "Saving…"
14253  action→ updateNote ["…","… x0 x1 x2 x3\n",…,{"baseVersion":2,"projection":true}]
14952  STATUS "Synced"
```

The server's final version (4) equals device one's saves alone. Device two's
`updateNote` calls hit the server's no-op path (same body, no version bump),
so there are no extra versions and no conflicts. The writes are still sent.
A plain (unshared) note does **not** do this: in the same test, device two of
a plain note never left "Synced" and sent no saves.

## Cost

Per remote edit burst, per watching device: one `saveCollabDoc`, one
`updateNote` (a server round trip plus an auth check and a SELECT, even
though it then writes nothing), plus `saveVersion` every 5 minutes per watching
device. With N devices or collaborators open on one note, every edit causes up
to N−1 extra rounds. Version history collects a snapshot from each open device
instead of only from whoever typed.

The label is the user-visible part: a phone left open on a shared note
flickers "Saving…" while someone else types.

## Finding (2026-12-02, milestone e)

The "likely cause" below is ruled out: Milkdown's listener does **not** fire
for y-prosemirror's remote changes (they carry `addToHistory: false`).
Checked in the app's WebView editor (same plugins): a device that only
receives a peer's edit gets no `markdownUpdated` at all
(`packages/editor-web/test/collab.spec.ts`). So the watcher's saves on the
web come from the editor's own collab code in `milkdown-editor.tsx`:
`scheduleReproject` (a peer's edit → after 1.5 s quiet, `onChange` with the
doc's text → `handleContentChange` → a projection save, plus `saveVersion`),
and the doc's `persistHandler`, which schedules `saveCollabDoc` for any update
that isn't the server's, peers' included.

The app avoids both: peers' edits are reported to it as `origin: "remote"`
and only kept on the phone, never saved; it reprojects only when its doc held
text the note's content didn't when it bound. The web is unchanged.

## Likely cause (unverified, superseded by the finding above)

The editor treats a remote Yjs change as a local edit. The comment above
`flushRef` in `milkdown-editor.tsx` says remote updates are applied with
`addToHistory=false`, "which the listener deliberately ignores". Milkdown's
listener does skip `addToHistory: false` transactions, but y-prosemirror's
sync plugin marks remote changes with
`tr.setMeta(ySyncPluginKey, { isChangeOrigin: true })`, and may not set
`addToHistory: false` on them. If so, `markdownUpdated` fires for remote
changes, `onChange` reaches `handleContentChange`, `decideEditorChange` sees
text that differs from the baseline, and the result is `persist: true`, then
"dirty" and `debouncedSave`.

The repeated `saveCollabDoc` may be a separate path: each bound client may
persist the doc on any update, wherever it came from. Check that separately.

The shared-note **recipient** view (`main[aria-label="Shared note"]`) wasn't
measured. It may do the same.

## Care needed before fixing

- **Durability.** Today the watching device's projection acts as a second
  writer: if the typing device's content save fails, a watcher's save can still
  bring `notes.content` up to date. Before removing it, confirm that the typing
  device's save path (with the quick retries from `4ae7a5b` and the offline
  queue), plus the doc→content catch-up on open, covers that case alone.
- **Don't drop real local edits.** Classify by transaction origin
  (`ySyncPluginKey` meta `isChangeOrigin`), not by timing or text comparison.
  A transaction can't be both local and remote, but a local edit made during a
  remote update must still be saved.
- **Baseline.** A remote change that isn't saved must still move the editor's
  baseline (`lastSavedContentRef`) to the merged text. Otherwise the next local
  keystroke looks like it also contains the remote text (harmless for a
  projection, but `backToBaseline` and the "Saving…" logic get it wrong).

## To diagnose

1. In a bound collab editor, log each transaction's metas (`addToHistory`,
   `ySyncPluginKey`) for a local keystroke versus an incoming remote update.
   This confirms or rules out the likely cause.
2. Re-run the two-device setup: two contexts signed in as the owner, the same
   shared note open on both, 600 ms `page.route` delay on server actions.
   Device one types; log device two's server actions and `save-status` text.
   (The removed diagnostic did this; `e2e/save-status.spec.ts` has the status
   recorder and the save-request matcher.)
3. Repeat with device two as the editing recipient (`/n/<shortcode>`).

## Done when

- A device that only watches a shared note sends no `updateNote` and no
  `saveVersion` for remote edits, and its label stays "Synced" throughout.
- `saveCollabDoc` from watchers is either gone or explained as needed.
- The typing device's saves and the stored doc are unchanged, and
  `collab-open-typing`, `collab-lifecycle`, `realtime-sync` and `save-status`
  stay green.
- A regression E2E test: two devices on a shared note, device one types, and
  device two's status log never shows "Saving…" and it sends no content save.
