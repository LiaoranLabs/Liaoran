const firebase = require("./firebase-config");

module.exports = {
  expo: {
    name: "Liaoran",
    slug: "liaoran",

    version: require("../../package.json").version,
    orientation: "default",
    icon: "./assets/icon.png",
    userInterfaceStyle: "automatic",
    ios: {
      bundleIdentifier: "com.liaoran.app",
      ...(firebase.analytics.ios ? { googleServicesFile: firebase.ios } : {}),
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
      blockedPermissions: [
        "com.google.android.gms.permission.AD_ID",
        "android.permission.ACCESS_ADSERVICES_AD_ID",
        "android.permission.ACCESS_ADSERVICES_ATTRIBUTION",
      ],
      ...(firebase.android ? { googleServicesFile: firebase.android } : {}),
      softwareKeyboardLayoutMode: "resize",
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#0f1011",
      },
    },
    web: {
      output: "single",
      favicon: "./assets/favicon.png",
    },
    plugins: [
      ...(firebase.analytics.ios || firebase.analytics.android
        ? ["./plugins/with-firebase"]
        : []),
      ...(firebase.analytics.ios
        ? [
            [
              "@react-native-firebase/analytics",
              { ios: { withoutAdIdSupport: true } },
            ],
            ["expo-build-properties", { ios: { useFrameworks: "dynamic" } }],
          ]
        : []),
      "expo-router",
      [
        "expo-splash-screen",
        {
          image: "./assets/icon.png",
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
      firebaseAnalytics: firebase.analytics,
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
