import { Platform } from "react-native";

type SocialProviderVisibilityOptions = {
  nativeAppleAvailable: boolean;
  platform?: string;
};

type LoginSocialProviderOptions = SocialProviderVisibilityOptions & {
  emailAndPassword?: boolean;
  socialProviders: string[];
};

const LOGIN_SOCIAL_PROVIDERS = ["github", "google", "apple"] as const;
const LOGIN_SOCIAL_PROVIDER_SET = new Set<string>(LOGIN_SOCIAL_PROVIDERS);
const NATIVE_LOGIN_PLATFORMS = new Set(["android", "ios"]);

function uniqueProviders(providers: readonly string[]): string[] {
  return Array.from(new Set(providers));
}

export function getVisibleSocialProviders(
  providers: string[],
  {
    platform = Platform.OS,
  }: SocialProviderVisibilityOptions,
): string[] {
  return providers.filter((provider) => {
    if (platform === "web") return true;
    if (platform === "android" || platform === "ios") {
      return LOGIN_SOCIAL_PROVIDER_SET.has(provider);
    }
    return false;
  });
}

export function getLoginSocialProviders({
  emailAndPassword = false,
  nativeAppleAvailable,
  platform = Platform.OS,
  socialProviders,
}: LoginSocialProviderOptions): string[] {
  const shouldIncludeDefaultProviders =
    emailAndPassword || NATIVE_LOGIN_PLATFORMS.has(platform);
  const providers = shouldIncludeDefaultProviders
    ? uniqueProviders([...LOGIN_SOCIAL_PROVIDERS, ...socialProviders])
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
