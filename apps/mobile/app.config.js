// app.json plus the build variant (APP_VARIANT, set by scripts/build-apk.mjs):
//   (unset)  the dev build: com.madstonedev.justnoted (Android; iOS stays
//            app.justnoted)
//   lan      a standalone APK for the local stack on the PC over Wi-Fi:
//            com.madstonedev.justnoted.lan ("JustNoted LAN"), so it installs
//            alongside the dev build and the store app; allows cleartext http
//   prod     the standalone production APK: com.madstonedev.justnoted
// Every variant gets the release-signing plugin: release builds are signed
// with the upload key from ~/.gradle/gradle.properties (JUSTNOTED_UPLOAD_*).
module.exports = ({ config }) => {
  const variant = process.env.APP_VARIANT || "dev";
  const plugins = [...(config.plugins ?? []), "./plugins/with-release-signing"];
  if (variant === "lan") {
    plugins.push("./plugins/with-cleartext");
    return {
      ...config,
      name: "JustNoted LAN",
      android: { ...config.android, package: "com.madstonedev.justnoted.lan" },
      ios: { ...config.ios, bundleIdentifier: "app.justnoted.lan" },
      plugins,
      extra: { ...config.extra, variant },
    };
  }
  return { ...config, plugins, extra: { ...config.extra, variant } };
};
