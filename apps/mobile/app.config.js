// Resolved at `expo start` / `expo prebuild` time, so process.env is
// available freely. Override the cloud URL per-run:
//
//   LIAORAN_CLOUD_URL=http://10.0.2.2:8787 pnpm --dir apps/mobile start   # Android emulator
//   LIAORAN_CLOUD_URL=http://192.168.1.29:8787 pnpm --dir apps/mobile start # real device on LAN
//   LIAORAN_CLOUD_URL=https://staging.liaoran.com pnpm --dir apps/mobile start # staging
//
// Defaults to `http://localhost:8787` which the iOS Simulator reaches
// directly.
module.exports = {
  expo: {
    name: "Liaoran",
    slug: "liaoran",
    version: "0.1.0",
    orientation: "portrait",
    userInterfaceStyle: "dark",
    ios: {
      bundleIdentifier: "com.liaoran.app",
      supportsTablet: false,
    },
    android: {
      package: "com.liaoran.app",
    },
    plugins: ["expo-router"],
    scheme: "liaoran",
    extra: {
      cloudUrl: process.env.LIAORAN_CLOUD_URL ?? "http://localhost:8787",
    },
  },
};
