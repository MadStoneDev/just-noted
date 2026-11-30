// Config plugin: sign release builds with the local keystore when the build
// passes its location (scripts/build-apk.mjs sets the JN_RELEASE_* Gradle
// properties from ~/.justnoted/keystore/keystore.properties). Without them,
// release builds keep Expo's default (the debug key), as before.
// Survives `expo prebuild --clean`, since android/ is generated.
const { withAppBuildGradle } = require("expo/config-plugins");

const RELEASE_CONFIG = `
        release {
            if (project.hasProperty('JN_RELEASE_STORE_FILE')) {
                storeFile file(project.property('JN_RELEASE_STORE_FILE'))
                storePassword project.property('JN_RELEASE_STORE_PASSWORD')
                keyAlias project.property('JN_RELEASE_KEY_ALIAS')
                keyPassword project.property('JN_RELEASE_KEY_PASSWORD')
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes("JN_RELEASE_STORE_FILE")) return cfg;
    // Add a `release` signing config next to `debug`.
    src = src.replace(/signingConfigs\s*\{/, (m) => `${m}${RELEASE_CONFIG}`);
    // Use it for release builds when the keystore was passed in.
    src = src.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
      "$1signingConfig project.hasProperty('JN_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
    );
    if (!src.includes("signingConfigs.release : signingConfigs.debug")) {
      throw new Error("with-release-signing: couldn't find the release signingConfig in android/app/build.gradle");
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
