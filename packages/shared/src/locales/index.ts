import { en } from "./en.ts";
import { zhCN } from "./zh-CN.ts";
import { defaultLocale, localeLabels, supportedLocales } from "./schema.ts";
import type { Locale, TranslationDictionary, TranslationKey } from "./schema.ts";

export { defaultLocale, localeLabels, supportedLocales };
export type { Locale, TranslationDictionary, TranslationKey };
export { getPreferredLocale, isLocale, resolveLocale } from "./schema.ts";

/** Wire header carrying the app's explicit locale selection — the ONE
 * name shared by the cloud routes and the web/mobile clients. */
export const LOCALE_HEADER = "x-liaoran-locale";

export const dictionaries: Record<Locale, TranslationDictionary> = {
  en,
  "zh-CN": zhCN,
};

export function translate(locale: Locale, key: TranslationKey) {
  return dictionaries[locale][key] ?? dictionaries[defaultLocale][key] ?? key;
}
