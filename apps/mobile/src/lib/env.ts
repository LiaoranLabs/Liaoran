import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as { cloudUrl?: string };

// iOS Simulator reaches the host's `localhost` directly.
// Android Emulator needs `10.0.2.2` — set `extra.cloudUrl` in app.json
// (or run with a different app.json variant) when targeting Android.
export const CLOUD_URL: string = extra.cloudUrl ?? "http://localhost:8787";
