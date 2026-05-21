import {
  createContext,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  DARK_PALETTE_CLASS,
  DEFAULT_THEME,
  THEME_ATTRIBUTE,
  THEME_STORAGE_KEY,
  THEME_TRANSITION_CLASS,
  getMigratedTheme,
  getThemeCssVariables,
  getThemeOption,
  isDarkPaletteTheme,
  isThemeName,
  type AppThemeName,
  type ThemeColorScheme,
} from "@/lib/themes";

type ThemeController = {
  activeTheme: AppThemeName;
  colorScheme: ThemeColorScheme;
  selectedTheme: AppThemeName;
  setSelectedTheme: (theme: AppThemeName | string) => void;
};

type AppThemeProviderProps = {
  children: ReactNode;
};

const LEGACY_SYSTEM_THEME = "system";
const ThemeContext = createContext<ThemeController | null>(null);

export const ThemeConsumer = ThemeContext.Consumer;

export function AppThemeProvider({ children }: AppThemeProviderProps) {
  const [selectedTheme, setSelectedThemeState] = useState<AppThemeName>(
    readStoredThemeSelection,
  );
  const previousTheme = useRef<AppThemeName | null>(null);

  const activeTheme = selectedTheme;
  const colorScheme = getThemeOption(activeTheme)?.colorScheme ?? "light";

  const setSelectedTheme = useCallback((theme: AppThemeName | string) => {
    const nextTheme = normalizeThemeSelection(theme);

    setSelectedThemeState(nextTheme);
    writeStoredThemeSelection(nextTheme);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const variables = getThemeCssVariables(activeTheme);

    root.setAttribute(THEME_ATTRIBUTE, activeTheme);

    for (const [name, value] of Object.entries(variables)) {
      root.style.setProperty(name, value);
    }

    root.classList.toggle(DARK_PALETTE_CLASS, isDarkPaletteTheme(activeTheme));
    root.style.colorScheme = colorScheme;

    if (previousTheme.current && previousTheme.current !== activeTheme) {
      root.classList.add(THEME_TRANSITION_CLASS);
      const timeout = window.setTimeout(() => {
        root.classList.remove(THEME_TRANSITION_CLASS);
      }, 220);

      previousTheme.current = activeTheme;
      return () => {
        window.clearTimeout(timeout);
        root.classList.remove(THEME_TRANSITION_CLASS);
      };
    }

    previousTheme.current = activeTheme;
    return undefined;
  }, [activeTheme, colorScheme]);

  const value = useMemo<ThemeController>(
    () => ({
      activeTheme,
      colorScheme,
      selectedTheme,
      setSelectedTheme,
    }),
    [activeTheme, colorScheme, selectedTheme, setSelectedTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

function normalizeThemeSelection(theme: AppThemeName | string): AppThemeName {
  const migratedTheme = getMigratedTheme(theme);

  if (migratedTheme) return migratedTheme;
  if (isThemeName(theme)) return theme;

  return DEFAULT_THEME;
}

function readStoredThemeSelection(): AppThemeName {
  if (typeof window === "undefined") return DEFAULT_THEME;

  try {
    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const selectedTheme = storedTheme
      ? normalizeThemeSelection(storedTheme)
      : DEFAULT_THEME;

    if (
      storedTheme &&
      (storedTheme === LEGACY_SYSTEM_THEME || storedTheme !== selectedTheme)
    ) {
      writeStoredThemeSelection(selectedTheme);
    }

    return selectedTheme;
  } catch {
    return DEFAULT_THEME;
  }
}

function writeStoredThemeSelection(theme: AppThemeName) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}
