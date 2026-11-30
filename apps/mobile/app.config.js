// app.json plus the build variant (APP_VARIANT, set by scripts/build-apk.mjs):
//   (unset)  the dev build: app.justnoted, as before
//   lan      a standalone APK for the local stack on the PC over Wi-Fi:
//            app.justnoted.lan ("JustNoted LAN"), so it installs alongside
//            the dev build and the store app; allows cleartext http to the PC
//   prod     the standalone production APK: app.justnoted
// Every variant gets the release-signing plugin (inert unless the build
// passes the keystore).
module.exports = ({ config }) => {
  const variant = process.env.APP_VARIANT || "dev";
  const plugins = [...(config.plugins ?? []), "./plugins/with-release-signing"];
  if (variant === "lan") {
    plugins.push("./plugins/with-cleartext");
    return {
      ...config,
      name: "JustNoted LAN",
      android: { ...config.android, package: "app.justnoted.lan" },
      ios: { ...config.ios, bundleIdentifier: "app.justnoted.lan" },
      plugins,
      extra: { ...config.extra, variant },
    };
  }
  return { ...config, plugins, extra: { ...config.extra, variant } };
};
