require("@expo/env").loadProjectEnv(__dirname, { silent: true });
const { analytics } = require("./firebase-config");

const platforms = {
  ...(!analytics.ios ? { ios: null } : {}),
  ...(!analytics.android ? { android: null } : {}),
};

module.exports = {
  dependencies: {
    "@react-native-firebase/app": { platforms },
    "@react-native-firebase/analytics": { platforms },
  },
};
