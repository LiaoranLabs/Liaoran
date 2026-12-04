import { en } from "./en.ts";
import { zhCN } from "./zh-CN.ts";
import { defaultLocale, localeLabels, supportedLocales } from "./schema.ts";
import type {
  Locale,
  TranslationDictionary,
  TranslationKey,
} from "./schema.ts";

export { defaultLocale, localeLabels, supportedLocales };
export type { Locale, TranslationDictionary, TranslationKey };
export { getPreferredLocale, isLocale, resolveLocale } from "./schema.ts";

export const LOCALE_HEADER = "x-liaoran-locale";

export const dictionaries: Record<Locale, TranslationDictionary> = {
  en,
  "zh-CN": zhCN,
};

export function translate(locale: Locale, key: TranslationKey) {
  return dictionaries[locale][key] ?? dictionaries[defaultLocale][key] ?? key;
}

export function formatTranslation(
  locale: Locale,
  key: TranslationKey,
  values: Record<string, string>,
) {
  return translate(locale, key).replace(
    /\{([^{}]+)\}/g,
    (placeholder, name: string) => Object.hasOwn(values, name) ? values[name]! : placeholder,
  );
}
