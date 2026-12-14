import { createGoogleAnalytics } from "@liaoran/shared/util/google-analytics";

export const trackPage = createGoogleAnalytics(
  __DEV__ ? undefined : process.env.EXPO_PUBLIC_GA_MEASUREMENT_ID,
);
