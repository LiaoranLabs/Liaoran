import {
  createContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  getMigratedThemeName,
  isThemeName,
  themes,
  type AppThemeName,
  type Theme,
} from "./colors";
import { syncBrowserBarsToTheme } from "./browser-bars";
import * as SecureStore from "../../lib/secure-storage";

const LEGACY_SYSTEM_THEME = "system";

interface ThemeContextValue {
  selectedTheme: AppThemeName;
  effectiveThemeName: AppThemeName;
  theme: Theme;
  setTheme: (next: AppThemeName) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
export const ThemeConsumer = ThemeContext.Consumer;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [selectedTheme, setSelectedTheme] =
    useState<AppThemeName>(DEFAULT_THEME);

  useEffect(() => {
    let cancelled = false;

    void SecureStore.getItemAsync(THEME_STORAGE_KEY).then((stored) => {
      if (cancelled || stored == null) return;

      const migratedTheme = getMigratedThemeName(stored);
      const nextTheme = migratedTheme ?? (isThemeName(stored) ? stored : undefined);

      if (nextTheme) {
        setSelectedTheme(nextTheme);
        if (migratedTheme) {
          void SecureStore.setItemAsync(THEME_STORAGE_KEY, migratedTheme);
        }
        return;
      }

      if (stored === LEGACY_SYSTEM_THEME) {
        void SecureStore.setItemAsync(THEME_STORAGE_KEY, DEFAULT_THEME);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveThemeName = selectedTheme;
  const theme = themes[effectiveThemeName] ?? themes[DEFAULT_THEME];

  useEffect(() => {
    syncBrowserBarsToTheme(theme);
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      selectedTheme,
      effectiveThemeName,
      theme,
      setTheme(next) {
        setSelectedTheme(next);
        void SecureStore.setItemAsync(THEME_STORAGE_KEY, next);
      },
    }),
    [effectiveThemeName, selectedTheme, theme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
