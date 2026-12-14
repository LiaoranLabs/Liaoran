const { withPlugins } = require("expo/config-plugins");

module.exports = function withFirebase(config) {
  const mods = config.mods ?? {};
  const result = withPlugins(
    {
      ...config,
      mods: { ...mods, android: { ...mods.android }, ios: { ...mods.ios } },
    },
    ["@react-native-firebase/app"],
  );
  for (const platform of ["android", "ios"]) {
    if (!config[platform]?.googleServicesFile) {
      result.mods[platform] = mods[platform] ?? {};
    }
  }
  return result;
};
