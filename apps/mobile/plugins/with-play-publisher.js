/**
 * Google Play uploads with Gradle Play Publisher (GPP 4.x: AGP 9), as a config plugin so it
 * survives `expo prebuild --clean` (android/ is generated and gitignored). Applied to the
 * production variant only (app.config.js); scripts/build-apk.mjs runs the upload.
 *
 * The upload uses a Google Cloud service account that can only release to testing tracks
 * (docs/mobile/play-release.md). Its JSON key stays OUTSIDE the repo; its path is a Gradle
 * property in ~/.gradle/gradle.properties, next to the upload key's:
 *
 *   JUSTNOTED_PLAY_CREDENTIALS=/home/<you>/.justnoted/play/justnoted-play-release.json
 *
 * Optional: JUSTNOTED_PLAY_RELEASE_STATUS=draft (default completed: testers get it at once;
 * draft is needed while the app itself is still a draft in Play Console).
 *
 * Track: internal. Release notes: android/app/src/main/play/release-notes/<locale>/internal.txt,
 * written by the build script from the version's CHANGELOG lines.
 */
const { withAppBuildGradle, withProjectBuildGradle } = require("expo/config-plugins");

const GPP_VERSION = "4.1.2";
const MARKER = "// justnoted-play-publisher";

function applyRoot(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  const withRepo = gradle.replace(/buildscript\s*\{\s*repositories\s*\{/, (m) => `${m}\n    gradlePluginPortal() ${MARKER}`);
  if (withRepo === gradle) throw new Error("with-play-publisher: buildscript repositories not found in build.gradle");
  const withDep = withRepo.replace(
    /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/,
    (m) => `${m}\n    classpath('com.github.triplet.gradle:play-publisher:${GPP_VERSION}') ${MARKER}`,
  );
  if (withDep === withRepo) throw new Error("with-play-publisher: buildscript dependencies not found in build.gradle");
  return withDep;
}

const PLAY_BLOCK = `
${MARKER}: upload release bundles to Google Play's internal testing track.
apply plugin: 'com.github.triplet.play'
play {
    if (project.hasProperty('JUSTNOTED_PLAY_CREDENTIALS')) {
        serviceAccountCredentials.set(file(project.property('JUSTNOTED_PLAY_CREDENTIALS')))
    }
    track.set('internal')
    defaultToAppBundles.set(true)
    releaseStatus.set(com.github.triplet.gradle.androidpublisher.ReleaseStatus.valueOf(
        (project.findProperty('JUSTNOTED_PLAY_RELEASE_STATUS') ?: 'completed').toString().toUpperCase()))
}
`;

function applyApp(gradle) {
  if (gradle.includes(MARKER)) return gradle;
  if (!/apply plugin:\s*["']com\.android\.application["']/.test(gradle)) {
    throw new Error("with-play-publisher: com.android.application not applied in app/build.gradle");
  }
  return `${gradle}\n${PLAY_BLOCK}`;
}

module.exports = (config) => {
  config = withProjectBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyRoot(cfg.modResults.contents);
    return cfg;
  });
  return withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applyApp(cfg.modResults.contents);
    return cfg;
  });
};
module.exports.applyRoot = applyRoot;
module.exports.applyApp = applyApp;
