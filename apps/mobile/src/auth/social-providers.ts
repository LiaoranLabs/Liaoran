import { Platform } from "react-native";

type SocialProviderVisibilityOptions = {
  nativeAppleAvailable: boolean;
  platform?: string;
};

export function getVisibleSocialProviders(
  providers: string[],
  {
    nativeAppleAvailable,
    platform = Platform.OS,
  }: SocialProviderVisibilityOptions,
): string[] {
  return providers.filter((provider) => {
    if (provider !== "apple") return true;
    if (platform === "web") return true;
    if (platform === "ios") return nativeAppleAvailable;
    return false;
  });
}

export function shouldUseNativeAppleSignIn(
  provider: string,
  {
    nativeAppleAvailable,
    platform = Platform.OS,
  }: SocialProviderVisibilityOptions,
): boolean {
  return provider === "apple" && platform === "ios" && nativeAppleAvailable;
}
