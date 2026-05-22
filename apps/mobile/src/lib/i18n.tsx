import {
  defaultLocale,
  getPreferredLocale,
  isLocale,
  localeLabels,
  supportedLocales,
  translate,
  type Locale,
  type TranslationKey,
} from "../locales";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

const LOCALE_STORAGE_KEY = "liaoran-mobile-locale";

export type TranslateFn = (key: TranslationKey) => string;

type I18nContextValue = {
  locale: Locale;
  locales: typeof supportedLocales;
  localeLabels: typeof localeLabels;
  setLocale: (locale: Locale) => void;
  t: TranslateFn;
};

const I18nContext = createContext<I18nContextValue | null>(null);

function getDeviceLocale(): Locale {
  try {
    return getPreferredLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return defaultLocale;
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(getDeviceLocale);

  useEffect(() => {
    let cancelled = false;
    void SecureStore.getItemAsync(LOCALE_STORAGE_KEY).then((stored) => {
      if (!cancelled && stored && isLocale(stored)) {
        setLocaleState(stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    void SecureStore.setItemAsync(LOCALE_STORAGE_KEY, next);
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
