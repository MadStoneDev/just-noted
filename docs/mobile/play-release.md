# Releasing the Android app to Google Play (Internal testing)

Every production build makes two files with one new build number
(`apps/mobile/build/apk/`):

- `JustNoted-prod-<version>-b<build>.apk`: for side-loading onto a phone.
- `JustNoted-prod-<version>-b<build>.aab`: the App Bundle for Google Play.

| Command | What it does |
| --- | --- |
| `npm run mobile:apk:prod` | A production build: APK + AAB (`mobile:aab:prod` is the same) |
| `npm run mobile:release` | A production build, then its AAB uploaded to **Internal testing** |
| `npm run mobile:play:upload` | Upload this version's newest AAB again, with no build (after a failed upload) |

As before, run `npm run mobile:version patch -- --note "…"` first: one
production build per version, and every build gets a new build number.

**Release notes** come from the version's CHANGELOG section. The change bullets
are used, but not the "Android build N" and "Uploaded" record lines. Whole lines
are kept within Google Play's 500-character limit. A successful upload adds
"Uploaded to Google Play internal testing (build N)" to the CHANGELOG. Commit it
along with `build-number.json`.

The upload uses [Gradle Play Publisher](https://github.com/Triple-T/gradle-play-publisher)
4.x (`apps/mobile/plugins/with-play-publisher.js`, production variant only).
It signs in as a dedicated Google Cloud **service account** that can only
release to testing tracks. That account's JSON key never goes into git.

## One-time setup: the release service account

### 1. Google Cloud: the account and its key

1. Open <https://console.cloud.google.com/> with the Google account that owns
   the Play developer account. In the project picker, choose **New project** and
   name it `justnoted-play-release`. Keeping it separate means nothing else
   shares this account.
2. Go to **APIs & Services › Library**, search for **Google Play Android
   Developer API**, and click **Enable**.
3. Go to **IAM & Admin › Service Accounts › Create service account**:
   - Name: `justnoted-play-release`. The ID fills itself in, giving
     `justnoted-play-release@justnoted-play-release.iam.gserviceaccount.com`.
   - **Permissions (optional)**: leave empty. Grant **no** Cloud roles.
   - **Principals with access**: leave empty. Click **Done**.
4. Open the new account and go to **Keys › Add key › Create new key › JSON ›
   Create**. A `.json` file downloads. It is the account's password, so treat it
   like one.
   - If Google says key creation is disabled by an organisation policy
     (`iam.disableServiceAccountKeyCreation`), the project belongs to an
     organisation. Create the project under **No organisation**, or have the
     organisation's admin allow keys for this one project.

### 2. Play Console: let it release to testing tracks only

1. Open <https://play.google.com/console/> and go to **Users and permissions ›
   Invite new users**.
2. Email address: the service account's address (`client_email` in the JSON).
3. **Account permissions**: leave every box **unticked**.
4. **App permissions › Add app › JustNoted › Apply**, then tick only:
   - **Releases › Release apps to testing tracks**

   (Play adds "View app information (read-only)" by itself.) Leave everything
   else unticked: no production releases, store listing, pricing or financial
   data.
5. Click **Invite user**. A service account doesn't need to accept the invitation.

New permissions can take a while to reach the API, occasionally up to a day.
Until then an upload fails with "The caller does not have permission".

### 3. The key on this PC (outside git)

From WSL, moving the download out of Windows' Downloads folder:

```bash
mkdir -p ~/.justnoted/play && chmod 700 ~/.justnoted/play
mv "/mnt/c/Users/<Windows user>/Downloads/justnoted-play-release-<id>.json" ~/.justnoted/play/justnoted-play-release.json
chmod 600 ~/.justnoted/play/justnoted-play-release.json
```

Then add this line to `~/.gradle/gradle.properties`, next to the
`JUSTNOTED_UPLOAD_*` lines. Use the absolute path: Gradle doesn't expand `~`.

```properties
JUSTNOTED_PLAY_CREDENTIALS=/home/<you>/.justnoted/play/justnoted-play-release.json
```

Both places are outside the repo, and the build script refuses a key that's
inside it. Back the key up with the upload keystore (`~/.justnoted/keystore/`).
If it's ever lost or leaked, delete the key in Cloud (**Service account › Keys**)
and create a new one.

Optional, in the same file:

- `JUSTNOTED_PLAY_LOCALE=en-AU`: the release notes' language. It must be a
  language in the app's store listing. The default is `en-US`.
- `JUSTNOTED_PLAY_RELEASE_STATUS=draft`: upload as a draft release. This is
  needed while the app itself is still a draft in Play Console ("Only releases
  with status draft may be created on draft app"). The default is `completed`,
  which makes the build available to internal testers straight away.

### 4. Before the first upload

- Google Play's API can't create an app. The app must exist in Play Console and
  must have had **one build uploaded by hand** (any track) before the API can
  upload.
- **Testing › Internal testing › Testers**: add a tester list (your own Google
  account at least) and open the opt-in link on the phone once.
- A build number can only be uploaded once. Gradle Play Publisher refuses one
  that Play already has.

## When an upload fails

The AAB is already built, so fix the cause (permissions, locale, draft status),
then run `npm run mobile:play:upload`. It uploads this version's newest AAB
without building again.
