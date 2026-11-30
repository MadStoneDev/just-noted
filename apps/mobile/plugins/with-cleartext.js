// Config plugin for the LAN build only (app.config.js): allow plain http://
// to the local stack on the PC (http://<LAN IP>:3050 and :54321). Release
// builds refuse cleartext by default; the production build never gets this.
const { withAndroidManifest } = require("expo/config-plugins");

module.exports = function withCleartext(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) app.$["android:usesCleartextTraffic"] = "true";
    return cfg;
  });
};
