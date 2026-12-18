import type { TranslationKey } from "../locales";

const BASE_BUTTON_CLASS_NAME =
  "min-h-[52px] w-full flex-row items-center justify-center rounded-full border px-4 py-3";
const BASE_CONTENT_CLASS_NAME = "flex-row items-center justify-center gap-2.5";
const BASE_TEXT_CLASS_NAME = "shrink text-center text-base font-semibold";
const BASE_LOGO_CLASS_NAME = "h-6 w-6 shrink-0 items-center justify-center";

export type SocialProviderButtonConfig = {
  buttonClassName: string;
  contentClassName: string;
  textClassName: string;
  logoClassName: string;
  logoSize: number;
  labelKey?: TranslationKey;
};

type SocialProviderButtonDefinition = {
  buttonClassName: string;
  textClassName: string;
  logoSize: number;
  labelKey?: TranslationKey;
};

const SOCIAL_PROVIDER_BUTTON_CONFIGS = {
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
