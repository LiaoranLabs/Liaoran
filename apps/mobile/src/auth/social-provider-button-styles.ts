import type { TranslationKey } from "../locales";

const BASE_BUTTON_CLASS_NAME =
  "min-h-12 w-full flex-row items-center justify-center rounded-xl border px-4 py-3";
const BASE_CONTENT_CLASS_NAME = "w-56 flex-row items-center justify-start gap-3";
const BASE_TEXT_CLASS_NAME = "flex-1 text-left text-base font-semibold";
const BASE_LOGO_CLASS_NAME = "h-6 w-6 shrink-0 items-center justify-center";

export type SocialProviderButtonConfig = {
  buttonClassName: string;
  contentClassName: string;
  textClassName: string;
  logoClassName: string;
  logoSize: number;
  labelKey?: TranslationKey;
};

// The per-provider deltas. The constant content/logo classes don't vary by
// provider, so they're folded in by getSocialProviderButtonStyles.
type SocialProviderButtonDefinition = {
  buttonClassName: string;
  textClassName: string;
  logoSize: number;
  labelKey?: TranslationKey;
};

const SOCIAL_PROVIDER_BUTTON_CONFIGS = {
  github: {
    buttonClassName: "border-[#24292f] bg-[#24292f]",
    textClassName: "text-white",
    logoSize: 22,
    labelKey: "login.continueWithGithub",
  },
  google: {
    buttonClassName: "border-[#747775] bg-white",
    textClassName: "text-[#1F1F1F]",
    logoSize: 20,
    labelKey: "login.continueWithGoogle",
  },
  apple: {
    buttonClassName: "border-black bg-black",
    textClassName: "text-white",
    logoSize: 22,
    labelKey: "login.continueWithApple",
  },
} satisfies Record<string, SocialProviderButtonDefinition>;

function getSocialProviderButtonConfig(
  provider: string,
): SocialProviderButtonDefinition {
  return (
    SOCIAL_PROVIDER_BUTTON_CONFIGS[
      provider as keyof typeof SOCIAL_PROVIDER_BUTTON_CONFIGS
    ] ?? {
      buttonClassName: "border-primary bg-primary",
      textClassName: "text-primary-foreground",
      logoSize: 20,
    }
  );
}

export function getSocialProviderButtonStyles(
  provider: string,
): SocialProviderButtonConfig {
  const config = getSocialProviderButtonConfig(provider);
  return {
    buttonClassName: `${BASE_BUTTON_CLASS_NAME} ${config.buttonClassName}`,
    contentClassName: BASE_CONTENT_CLASS_NAME,
    textClassName: `${BASE_TEXT_CLASS_NAME} ${config.textClassName}`,
    logoClassName: BASE_LOGO_CLASS_NAME,
    logoSize: config.logoSize,
    labelKey: config.labelKey,
  };
}
