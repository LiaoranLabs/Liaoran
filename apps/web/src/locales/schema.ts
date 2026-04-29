export const supportedLocales = ["en", "zh-CN"] as const;

export type Locale = (typeof supportedLocales)[number];

export const defaultLocale: Locale = "en";

export const localeLabels: Record<Locale, string> = {
  en: "English",
  "zh-CN": "简体中文",
};

export const messageKeys = [
  "common.language",
  "common.loading",
  "common.cancel",
  "common.save",

  "header.toggleSidebar",
  "header.signOut",
  "header.settings",

  "sidebar.inbox",
  "sidebar.settings",

  "auth.signIn",
  "auth.signInTitle",
  "auth.signUpTitle",
  "auth.email",
  "auth.password",
  "auth.name",
  "auth.create",
  "auth.signUp",
  "auth.haveAccount",
  "auth.noAccount",
  "auth.signInError",
  "auth.signUpError",

  "settings.title",
  "settings.account",
  "settings.appearance",
  "settings.theme",
  "settings.themeDark",
  "settings.themeLight",
  "settings.language",

  "inbox.title",
  "inbox.empty",
  "inbox.placeholder",

  "task.delete",
  "task.markDone",
  "task.statusChanged",

  "capture.placeholder",
  "capture.submit",
] as const;

export type TranslationKey = (typeof messageKeys)[number];
export type TranslationDictionary = Record<TranslationKey, string>;

export function isLocale(value: string): value is Locale {
  return supportedLocales.includes(value as Locale);
}

export function resolveLocale(value?: string | null): Locale {
  if (value && isLocale(value)) return value;
  return defaultLocale;
}

export function getPreferredLocale(value?: string | null): Locale {
  if (!value) return defaultLocale;
  if (value.toLowerCase().startsWith("zh")) return "zh-CN";
  return resolveLocale(value);
}
