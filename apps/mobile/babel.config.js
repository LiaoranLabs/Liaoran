module.exports = function (api) {
  api.cache(true);
  return {
    presets: [["babel-preset-expo", { jsxImportSource: "nativewind" }]],
    // reanimated 4 split the worklet plugin into its own package; it
    // MUST be the last entry. @gorhom/bottom-sheet uses worklets under
    // the hood, so without this Hermes throws "Exception in HostFunction".
    plugins: ["react-native-worklets/plugin"],
  };
};
