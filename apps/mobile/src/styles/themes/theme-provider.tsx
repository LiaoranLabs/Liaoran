import {
  createContext,
  useContext,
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

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within a ThemeProvider");
  return context.theme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemColorScheme = useColorScheme();
  const [selectedTheme, setSelectedTheme] = useState<AppThemeSelection>(
    DEFAULT_THEME_SELECTION,
  );

  useEffect(() => {
    let cancelled = false;

    void SecureStore.getItemAsync(THEME_STORAGE_KEY).then((stored) => {
      if (cancelled || stored == null) return;

      if (isThemeSelection(stored)) {
        setSelectedTheme(stored);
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
