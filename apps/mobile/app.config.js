const path = require("path");
const fs = require("fs");

const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ??
  (fs.existsSync(path.join(__dirname, "google-services.json"))
    ? path.join(__dirname, "google-services.json")
    : undefined);

module.exports = {
  expo: {
    name: "Liaoran",
    slug: "liaoran",

    version: require("../../package.json").version,
    orientation: "default",
    icon: path.join(__dirname, "assets/icon.png"),
    userInterfaceStyle: "automatic",
    ios: {
      bundleIdentifier: "com.liaoran.app",
      supportsTablet: true,
      usesAppleSignIn: true,

      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        UIViewControllerBasedStatusBarAppearance: true,
        NSAlarmKitUsageDescription:
          "Ring an alarm at the time you choose for a task.",
        NSCameraUsageDescription:
          "Take photos to attach to tasks and conversations with your agents.",
        NSPhotoLibraryUsageDescription:
          "Pick images from your library to attach to tasks.",
      },
    },
    android: {
      package: "com.liaoran.app",
      ...(googleServicesFile ? { googleServicesFile } : {}),
      softwareKeyboardLayoutMode: "resize",
      adaptiveIcon: {
        foregroundImage: path.join(__dirname, "assets/adaptive-icon.png"),
        backgroundColor: "#0f1011",
      },
    },
    web: {
      output: "single",
      favicon: path.join(__dirname, "assets/favicon.png"),
    },
    plugins: [
      "expo-router",
      [
        "expo-splash-screen",
        {
          image: path.join(__dirname, "assets/icon.png"),
          imageWidth: 96,
          resizeMode: "contain",
          backgroundColor: "#ffffff",
          dark: {
            backgroundColor: "#0f1011",
          },
        },
      ],
      "expo-secure-store",
      "expo-notifications",
      "expo-apple-authentication",
      [
        "expo-image-picker",
        {
          photosPermission: "Pick images from your library to attach to tasks.",
          cameraPermission:
            "Take photos to attach to tasks and conversations with your agents.",
          microphonePermission: false,
        },
      ],
    ],
    scheme: "liaoran",
    extra: {
      cloudUrl: process.env.LIAORAN_CLOUD_URL ?? "http://localhost:8787",
      eas: {
        projectId:
          process.env.EAS_PROJECT_ID ?? "88314abc-bd9b-4af4-b3d1-56fadddcea49",
      },
    },
    // Native dependency changes (including SDK upgrades) require a new runtime.
    runtimeVersion: { policy: "fingerprint" },
    updates: {},
  },
};
