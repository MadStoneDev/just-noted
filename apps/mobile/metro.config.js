// Expo configures Metro for the monorepo itself (watchFolders, node_modules
// lookup). One addition: the web app at the repo root is on a different React
// than this Expo SDK, so npm keeps this app's React in apps/mobile/node_modules
// while react-native and friends are hoisted to the root, where `require("react")`
// would find the web's copy. Two Reacts in one bundle crash at runtime, so pin
// every import of react (and its subpaths) to this app's copy.
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

const pinned = ["react"];
const appModules = path.join(__dirname, "node_modules");

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  const pkg = pinned.find((p) => moduleName === p || moduleName.startsWith(p + "/"));
  if (pkg) {
    return resolve({ ...context, originModulePath: path.join(appModules, "_pin.js") }, moduleName, platform);
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
