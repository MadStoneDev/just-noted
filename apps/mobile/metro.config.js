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

// EXPO_NO_DOTENV (set by `npm run mobile:local-stack`) only stops the CLI
// from loading .env files into its own process. In development Expo ALSO
// bundles this app's .env, .env.local, … as modules and merges them over
// process.env at runtime (the expo/virtual/env context, for env hot reload),
// so .env.local's production values still won. Hide those files from Metro
// then: the context finds nothing and the app sees only the values the script
// passes.
const truthy = (v) => !!v && !/^(0|false|no)$/i.test(v);
if (truthy(process.env.EXPO_NO_DOTENV)) {
  const escaped = __dirname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const dotenvFiles = new RegExp(`^${escaped}[\\/]\\.env(\\..*)?$`);
  const existing = config.resolver.blockList;
  config.resolver.blockList = [...(Array.isArray(existing) ? existing : existing ? [existing] : []), dotenvFiles];
}

module.exports = config;
