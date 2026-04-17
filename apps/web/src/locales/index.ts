import { en } from "./en";
import { zhCN } from "./zh-CN";
import { defaultLocale, localeLabels, supportedLocales } from "./schema";
import type { Locale, TranslationDictionary, TranslationKey } from "./schema";

export { defaultLocale, localeLabels, supportedLocales };
export type { Locale, TranslationDictionary, TranslationKey };
export { getPreferredLocale, isLocale, resolveLocale } from "./schema";

export const dictionaries: Record<Locale, TranslationDictionary> = {
  en,
  "zh-CN": zhCN,
};
