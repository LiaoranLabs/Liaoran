import * as SecureStore from "expo-secure-store";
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
  SYSTEM_THEME,
  THEME_STORAGE_KEY,
  getEffectiveThemeName,
  getMigratedThemeName,
  isThemeName,
  themes,
  type AppThemeName,
  type Theme,
  type ThemeColorScheme,
  type ThemeSelection,
} from "./colors";

interface ThemeContextValue {
  selectedTheme: ThemeSelection;
  effectiveThemeName: AppThemeName;
  theme: Theme;
  setTheme: (next: ThemeSelection) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
export const ThemeConsumer = ThemeContext.Consumer;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemColorScheme = useColorScheme() as ThemeColorScheme | null;
  const [selectedTheme, setSelectedTheme] =
    useState<ThemeSelection>(SYSTEM_THEME);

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

      if (stored === SYSTEM_THEME) {
        setSelectedTheme(SYSTEM_THEME);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveThemeName = getEffectiveThemeName(
    selectedTheme,
    systemColorScheme,
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      selectedTheme,
      effectiveThemeName,
      theme: themes[effectiveThemeName] ?? themes[DEFAULT_THEME],
      setTheme(next) {
        setSelectedTheme(next);
        void SecureStore.setItemAsync(THEME_STORAGE_KEY, next);
      },
    }),
    [effectiveThemeName, selectedTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
