import { createContext, createElement, useContext, useEffect, useMemo, type ReactNode } from "react";
import { translate as translateMessage } from "@/locales";
import { localeLabels, supportedLocales, type Locale, type TranslationKey } from "@/locales";
import { useUiStore } from "@/stores/ui";
import { persistUserLanguagePreference } from "@/lib/user-language-preference";

type I18nContextValue = {
  locale: Locale;
  locales: typeof supportedLocales;
  localeLabels: typeof localeLabels;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function translate(locale: Locale, key: TranslationKey) {
  return translateMessage(locale, key);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useUiStore((state) => state.locale);
  const setLocale = useUiStore((state) => state.setLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, "brand.documentTitle");
    // The local choice remains instant/offline-first; the authenticated
    // mirror lets future background Agent turns use the same language.
    void persistUserLanguagePreference(locale).catch(() => undefined);
  }, [locale]);

  const value = useMemo<I18nContextValue>(() => ({
    locale,
    locales: supportedLocales,
    localeLabels,
    setLocale,
    t: (key) => translate(locale, key),
  }), [locale, setLocale]);

  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return context;
}
