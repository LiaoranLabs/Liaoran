const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);
const { assetExts, sourceExts } = config.resolver;

config.watchFolders = [workspaceRoot];
config.transformer.babelTransformerPath = require.resolve(
  "react-native-svg-transformer/expo",
);
config.resolver.assetExts = assetExts.filter((ext) => ext !== "svg");
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
config.resolver.assetExts = [...config.resolver.assetExts, "wasm"];
config.resolver.sourceExts = [...sourceExts, "svg"];
// Respect package.json `exports` field — needed for the
// `@liaoran/shared/http` subpath to resolve.
config.resolver.unstable_enablePackageExports = true;

module.exports = withNativeWind(config, { input: "./global.css" });
