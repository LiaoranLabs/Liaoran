import {
  createContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";
import {
  DEFAULT_THEME,
  DEFAULT_THEME_SELECTION,
  THEME_STORAGE_KEY,
  getMigratedThemeName,
  isThemeSelection,
  resolveThemeSelection,
  themes,
  type AppThemeName,
  type AppThemeSelection,
  type Theme,
} from "./colors";
import { syncBrowserBarsToTheme } from "./browser-bars";
import * as SecureStore from "../../lib/secure-storage";

interface ThemeContextValue {
  selectedTheme: AppThemeSelection;
  effectiveThemeName: AppThemeName;
  theme: Theme;
  setTheme: (next: AppThemeSelection) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
export const ThemeConsumer = ThemeContext.Consumer;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemColorScheme = useColorScheme();
  const [selectedTheme, setSelectedTheme] =
    useState<AppThemeSelection>(DEFAULT_THEME_SELECTION);

  useEffect(() => {
    let cancelled = false;

    void SecureStore.getItemAsync(THEME_STORAGE_KEY).then((stored) => {
      if (cancelled || stored == null) return;

      const migratedTheme = getMigratedThemeName(stored);
      const nextTheme =
        migratedTheme ?? (isThemeSelection(stored) ? stored : undefined);

      if (nextTheme) {
        setSelectedTheme(nextTheme);
        if (migratedTheme) {
          void SecureStore.setItemAsync(THEME_STORAGE_KEY, migratedTheme);
        }
        return;
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveThemeName = resolveThemeSelection(
    selectedTheme,
    systemColorScheme,
  );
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
