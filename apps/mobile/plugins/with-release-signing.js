/**
 * Local Android release signing, as a config plugin so it survives `expo prebuild --clean`
 * (android/ is generated and gitignored). The same pattern as Azimuth, JustSent and JustReel.
 *
 * Release builds are signed with the JustNoted upload keystore, using Gradle properties kept
 * OUTSIDE the repo, in ~/.gradle/gradle.properties:
 *
 *   JUSTNOTED_UPLOAD_STORE_FILE=/home/<you>/.justnoted/keystore/justnoted-release.jks
 *   JUSTNOTED_UPLOAD_STORE_PASSWORD=...
 *   JUSTNOTED_UPLOAD_KEY_ALIAS=justnoted
 *   JUSTNOTED_UPLOAD_KEY_PASSWORD=...
 *
 * Without them a release build fails with that explanation instead of quietly using the debug
 * key (an APK signed with it can never be updated by the real one). Debug builds keep the debug key.
 *
 * On EAS Build (EAS_BUILD is set) the check is skipped: EAS appends its own signing config to
 * app/build.gradle after prebuild and signs with the keystore stored on its servers.
 */
const { withAppBuildGradle } = require("expo/config-plugins");

const MARKER = "// justnoted-release-signing";
const PROPS = ["STORE_FILE", "STORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD"].map((k) => `JUSTNOTED_UPLOAD_${k}`);

const SIGNING_CONFIG = `
        ${MARKER}
        justnotedUpload {
            if (project.hasProperty('JUSTNOTED_UPLOAD_STORE_FILE')) {
                storeFile file(project.property('JUSTNOTED_UPLOAD_STORE_FILE'))
                storePassword project.property('JUSTNOTED_UPLOAD_STORE_PASSWORD')
                keyAlias project.property('JUSTNOTED_UPLOAD_KEY_ALIAS')
                keyPassword project.property('JUSTNOTED_UPLOAD_KEY_PASSWORD')
            }
        }`;

const RELEASE_GUARD = `
${MARKER}: never ship a debug-signed release by accident.
gradle.taskGraph.whenReady { graph ->
    def releaseTask = graph.allTasks.any { it.project == project && it.name ==~ /(?i).*release.*/ && (it.name.startsWith('assemble') || it.name.startsWith('bundle') || it.name.startsWith('package')) }
    if (releaseTask && System.getenv('EAS_BUILD') == null && !project.hasProperty('JUSTNOTED_UPLOAD_STORE_FILE')) {
        throw new GradleException("Release signing isn't set up. Add ${PROPS.join(", ")} to ~/.gradle/gradle.properties (see apps/mobile/plugins/with-release-signing.js).")
    }
}
`;

function applySigning(gradle) {
  if (gradle.includes(MARKER)) return gradle;

  const withConfig = gradle.replace(/signingConfigs\s*\{/, (m) => `${m}${SIGNING_CONFIG}`);
  if (withConfig === gradle) throw new Error("with-release-signing: signingConfigs block not found in app/build.gradle");

  // Inside buildTypes.release only: debug key -> upload key.
  const releaseRe = /(buildTypes\s*\{[\s\S]*?\brelease\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
  if (!releaseRe.test(withConfig)) throw new Error("with-release-signing: release signingConfig not found in app/build.gradle");
  const withRelease = withConfig.replace(
    releaseRe,
    (_m, head) => `${head}// Upload key from Gradle properties outside the repo (plugins/with-release-signing.js).\n            signingConfig signingConfigs.justnotedUpload`,
  );
  return `${withRelease}\n${RELEASE_GUARD}`;
}

module.exports = (config) =>
  withAppBuildGradle(config, (cfg) => {
    cfg.modResults.contents = applySigning(cfg.modResults.contents);
    return cfg;
  });
module.exports.applySigning = applySigning;
