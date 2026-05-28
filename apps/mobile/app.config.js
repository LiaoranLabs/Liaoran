// Resolved at `expo start` / `expo prebuild` / `eas build` time, so
// process.env is available. EAS profiles in eas.json wire the prod
// cloudUrl; local dev overrides per-run:
//
//   LIAORAN_CLOUD_URL=http://10.0.2.2:8787 pnpm --dir apps/mobile start   # Android emulator
//   LIAORAN_CLOUD_URL=http://192.168.1.29:8787 pnpm --dir apps/mobile start # real device on LAN
//
// Defaults to `http://localhost:8787` which the iOS Simulator reaches
// directly.
module.exports = {
  expo: {
    name: "Liaoran",
    slug: "liaoran",
    version: "0.1.0",
    orientation: "portrait",
    backgroundColor: "#0f1011",
    userInterfaceStyle: "automatic",
    androidStatusBar: {
      backgroundColor: "#0f1011",
      barStyle: "light-content",
      translucent: false,
    },
    androidNavigationBar: {
      backgroundColor: "#0f1011",
      barStyle: "light-content",
      enforceContrast: false,
    },
    ios: {
      bundleIdentifier: "com.liaoran.app",
      supportsTablet: false,
      // App Store requires explicit purpose strings even when unused
      // since iOS will reject submissions otherwise.
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        NSCameraUsageDescription:
          "Take photos to attach to tasks and conversations with your agents.",
        NSPhotoLibraryUsageDescription:
          "Pick images from your library to attach to tasks.",
        NSMicrophoneUsageDescription:
          "Used by the camera when recording video to attach to a task.",
      },
    },
    android: {
      package: "com.liaoran.app",
      softwareKeyboardLayoutMode: "resize",
      // versionCode auto-increments via eas.json's production profile
      // (autoIncrement: true) — no manual bumps needed before submit.
    },
    plugins: [
      "expo-router",
      "expo-secure-store",
      [
        "expo-image-picker",
        {
          // Same purpose strings as the iOS infoPlist above; the plugin
          // also wires the matching Android manifest entries.
          photosPermission:
            "Pick images from your library to attach to tasks.",
          cameraPermission:
            "Take photos to attach to tasks and conversations with your agents.",
          microphonePermission:
            "Used by the camera when recording video to attach to a task.",
        },
      ],
    ],
    scheme: "liaoran",
    extra: {
      cloudUrl: process.env.LIAORAN_CLOUD_URL ?? "http://localhost:8787",
      // EAS injects projectId at build time once `eas init` has run.
      eas: {
        projectId: process.env.EAS_PROJECT_ID,
      },
    },
    runtimeVersion: { policy: "appVersion" },
    updates: {
      // OTA updates land here once you run `eas update --branch production`.
      // Until you run `eas init`, leave the URL placeholder — eas init
      // rewrites this block in place.
    },
  },
};
