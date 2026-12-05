// app.json plus the build variant (APP_VARIANT, set by scripts/build-apk.mjs):
//   (unset)  the dev build: com.madstonedev.justnoted
//   lan      a standalone APK for the local stack on the PC over Wi-Fi:
//            com.madstonedev.justnoted.lan ("JustNoted LAN"), so it installs
//            alongside the dev build and the store app; allows cleartext http
//   prod     the standalone production APK: com.madstonedev.justnoted
// Every variant gets the release-signing plugin: release builds are signed
// with the upload key from ~/.gradle/gradle.properties (JUSTNOTED_UPLOAD_*).
// prod also gets Gradle Play Publisher (plugins/with-play-publisher.js), for
// `npm run mobile:play:upload` (docs/mobile/play-release.md).
//
// Version (docs/mobile/PLAN.md "Versions"): one source of truth each.
//   version      apps/mobile/package.json (npm run mobile:version)
//   build        apps/mobile/build-number.json: Android versionCode and iOS
//                buildNumber; scripts/build-apk.mjs takes the next one for
//                every build (never reused). EAS: eas.json appVersionSource
//                "local", so it uses these too.
//   commit       APP_COMMIT (the build script sets it), else git's HEAD
// Settings › About shows "Version X.Y.Z (build N)"; the commit and server are
// in the About screen's Testing menu (seven taps on the version).
const { execSync } = require("node:child_process");
const pkg = require("./package.json");
const { build } = require("./build-number.json");

function commit() {
  if (process.env.APP_COMMIT) return process.env.APP_COMMIT;
  try {
    return execSync("git rev-parse --short=7 HEAD", { cwd: __dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return null;
  }
}

module.exports = ({ config }) => {
  const variant = process.env.APP_VARIANT || "dev";
  const plugins = [...(config.plugins ?? []), "./plugins/with-release-signing"];
  const versioned = {
    ...config,
    version: pkg.version,
    android: { ...config.android, versionCode: build },
    ios: { ...config.ios, buildNumber: String(build) },
    extra: { ...config.extra, variant, build, commit: commit() },
  };
  if (variant === "lan") {
    plugins.push("./plugins/with-cleartext");
    return {
      ...versioned,
      name: "JustNoted LAN",
      android: { ...versioned.android, package: "com.madstonedev.justnoted.lan" },
      ios: { ...versioned.ios, bundleIdentifier: "com.madstonedev.justnoted.lan" },
      plugins,
    };
  }
  if (variant === "prod") plugins.push("./plugins/with-play-publisher");
  return { ...versioned, plugins };
};
