import { landingLocale, landingPaths } from "@liaoran/shared/locales/landing";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { translate as translateMessage } from "@/locales";
import {
  localeLabels,
  supportedLocales,
  type Locale,
  type TranslationKey,
} from "@/locales";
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
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const preference = useUiStore((state) => state.locale);
  const setPreference = useUiStore((state) => state.setLocale);
  const pageLocale = landingLocale(pathname);
  const locale = pageLocale ?? preference;

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(
      locale,
      pageLocale ? "landing.hero.title" : "brand.documentTitle",
    );
  }, [locale, pageLocale]);

  useEffect(() => {
    if (pageLocale) return;
    void persistUserLanguagePreference(preference).catch(() => undefined);
  }, [preference, pageLocale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      locales: supportedLocales,
      localeLabels,
      setLocale: (next) => {
        setPreference(next);
        if (pageLocale) {
          void persistUserLanguagePreference(next).catch(() => undefined);
          void navigate(
            { pathname: landingPaths[next], search, hash },
            { replace: true },
          );
        }
      },
      t: (key) => translate(locale, key),
    }),
    [locale, setPreference, pageLocale, navigate, search, hash],
  );

  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return context;
}
