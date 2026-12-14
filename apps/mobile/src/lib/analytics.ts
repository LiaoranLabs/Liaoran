import { createPageTracker } from "@liaoran/shared/util/analytics-page";
import Constants from "expo-constants";
import { Platform } from "react-native";

async function loadAnalytics() {
  const { getAnalytics, setAnalyticsCollectionEnabled, logScreenView } =
    await import("@react-native-firebase/analytics");
  const analytics = getAnalytics();
  await setAnalyticsCollectionEnabled(analytics, !__DEV__);
  if (__DEV__) return;
  return (name: string) =>
    logScreenView(analytics, { screen_name: name, screen_class: name });
}

let analytics: ReturnType<typeof loadAnalytics> | undefined;

export const trackPage = createPageTracker(({ name }) => {
  if (!Constants.expoConfig?.extra?.firebaseAnalytics?.[Platform.OS]) return;
  analytics ??= loadAnalytics();
  void analytics.then((logScreen) => logScreen?.(name)).catch(() => {});
});
