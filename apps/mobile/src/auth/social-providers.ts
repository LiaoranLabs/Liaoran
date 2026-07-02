import { Platform } from "react-native";

type SocialProviderVisibilityOptions = {
  nativeAppleAvailable: boolean;
  platform?: string;
};

type LoginSocialProviderOptions = SocialProviderVisibilityOptions & {
  emailAndPassword?: boolean;
  socialProviders: string[];
};

const DEV_LOGIN_SOCIAL_PROVIDERS = ["google", "apple"] as const;

function uniqueProviders(providers: readonly string[]): string[] {
  return Array.from(new Set(providers));
}

export function getVisibleSocialProviders(
  providers: string[],
  {
    nativeAppleAvailable,
    platform = Platform.OS,
  }: SocialProviderVisibilityOptions,
): string[] {
  return providers.filter((provider) => {
    if (platform === "web") return true;
    if (platform === "android") return provider === "google";
    if (platform === "ios") return provider === "apple" && nativeAppleAvailable;
    return false;
  });
}

export function getLoginSocialProviders({
  emailAndPassword = false,
  nativeAppleAvailable,
  platform = Platform.OS,
  socialProviders,
}: LoginSocialProviderOptions): string[] {
  const providers = emailAndPassword
    ? uniqueProviders([...DEV_LOGIN_SOCIAL_PROVIDERS, ...socialProviders])
    : socialProviders;
  return getVisibleSocialProviders(providers, {
    nativeAppleAvailable,
    platform,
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
