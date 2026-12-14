const fs = require("node:fs");
const path = require("node:path");

function configFile(value, filename) {
  const local = path.join(__dirname, filename);
  return value?.trim() || (fs.existsSync(local) ? filename : undefined);
}

const android = configFile(
  process.env.GOOGLE_SERVICES_JSON,
  "google-services.json",
);
const ios = configFile(
  process.env.GOOGLE_SERVICES_PLIST,
  "GoogleService-Info.plist",
);
const enabled = process.env.FIREBASE_ANALYTICS_ENABLED === "true";

module.exports = {
  android,
  ios,
  analytics: {
    android: enabled && Boolean(android),
    ios: enabled && Boolean(ios),
  },
};
