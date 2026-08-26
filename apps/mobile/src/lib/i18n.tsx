import {
  localeLabels,
  supportedLocales,
  translate,
  type Locale,
  type TranslationKey,
} from "../locales";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  getDeviceLocale,
  getStoredLocalePreference,
  setStoredLocalePreference,
} from "./locale-preference";
import { persistUserLanguagePreference } from "./user-language-preference";

export type TranslateFn = (key: TranslationKey) => string;

type I18nContextValue = {
  locale: Locale;
  locales: typeof supportedLocales;
  localeLabels: typeof localeLabels;
  setLocale: (locale: Locale) => void;
  t: TranslateFn;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getDeviceLocale);

  useEffect(() => {
    let cancelled = false;
    // A setLocale racing this read wins: getStoredLocalePreference
    // re-checks the in-memory snapshot after every await, so `resolved`
    // is always the freshest selection.
    void getStoredLocalePreference().then((resolved) => {
      if (cancelled) return;
      setLocaleState(resolved);
      void persistUserLanguagePreference(resolved).catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    void setStoredLocalePreference(next).catch(() => undefined);
    void persistUserLanguagePreference(next).catch(() => undefined);
  }, []);

  const t = useCallback<TranslateFn>((key) => translate(locale, key), [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      locales: supportedLocales,
      localeLabels,
      setLocale,
      t,
    }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used within an I18nProvider");
  }
  return context;
}
