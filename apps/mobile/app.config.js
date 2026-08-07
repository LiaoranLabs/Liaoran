// Resolved at `expo start` / `expo prebuild` / `eas build` time, so
// process.env is available. EAS profiles in eas.json wire the prod
// cloudUrl; local dev overrides per-run:
//
//   LIAORAN_CLOUD_URL=http://10.0.2.2:8787 pnpm --dir apps/mobile start   # Android emulator
//   LIAORAN_CLOUD_URL=http://192.168.1.29:8787 pnpm --dir apps/mobile start # real device on LAN
//
// Defaults to `http://localhost:8787` which the iOS Simulator reaches
// directly.
const path = require("path");
const fs = require("fs");

// Android push (FCM) wiring: drop the Firebase-generated
// google-services.json next to this file (package com.liaoran.app) and
// it is picked up automatically at the next `eas build`. Not a secret —
// it ships inside every APK. Until it exists, Android builds simply
// have no push (and the local reminder fallback covers notifications).
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ??
  (fs.existsSync(path.join(__dirname, "google-services.json"))
    ? path.join(__dirname, "google-services.json")
    : undefined);

module.exports = {
  expo: {
    name: "Liaoran",
    slug: "liaoran",
    // Single version source: the monorepo root package.json (web's
    // vite.config.ts reads the same file). Baked into native builds at
    // eas build time; OTA/JS updates don't change nativeAppVersion.
    version: require("../../package.json").version,
    orientation: "portrait",
    icon: path.join(__dirname, "assets/icon.png"),
    userInterfaceStyle: "automatic",
    ios: {
      bundleIdentifier: "com.liaoran.app",
      supportsTablet: false,
      usesAppleSignIn: true,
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
      ...(googleServicesFile ? { googleServicesFile } : {}),
      softwareKeyboardLayoutMode: "resize",
      adaptiveIcon: {
        foregroundImage: path.join(__dirname, "assets/adaptive-icon.png"),
        backgroundColor: "#0f1011",
      },
      // versionCode auto-increments via eas.json's production profile
      // (autoIncrement: true) — no manual bumps needed before submit.
    },
    web: {
      favicon: path.join(__dirname, "assets/favicon.png"),
    },
    plugins: [
      "expo-router",
      "expo-secure-store",
      "expo-notifications",
      "expo-apple-authentication",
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
      eas: {
        // Hardcoded literal (Expo's standard practice — the id is
        // public, it ships in every manifest). Push registration
        // silently aborts without it, so it must never depend on an
        // env var being exported in whichever shell runs the build.
        projectId:
          process.env.EAS_PROJECT_ID ??
          "88314abc-bd9b-4af4-b3d1-56fadddcea49",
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
