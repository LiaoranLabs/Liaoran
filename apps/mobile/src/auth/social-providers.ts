import { Platform } from "react-native";

type SocialProviderVisibilityOptions = {
  nativeAppleAvailable: boolean;
  platform?: string;
};

type LoginSocialProviderOptions = SocialProviderVisibilityOptions & {
  emailAndPassword?: boolean;
  socialProviders: string[];
};

const DEV_LOGIN_SOCIAL_PROVIDERS = ["github", "google", "apple"] as const;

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
    if (provider !== "apple") return true;
    if (platform === "web") return true;
    if (platform === "ios") return nativeAppleAvailable;
    if (platform === "android") return true;
    return false;
  });
}

export function getLoginSocialProviders({
  emailAndPassword = false,
  nativeAppleAvailable,
  platform = Platform.OS,
  socialProviders,
}: LoginSocialProviderOptions): string[] {
  if (emailAndPassword) {
    return uniqueProviders([...DEV_LOGIN_SOCIAL_PROVIDERS, ...socialProviders]);
  }

  return getVisibleSocialProviders(socialProviders, {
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
