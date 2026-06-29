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
  DEFAULT_THEME_SELECTION,
  THEME_ATTRIBUTE,
  THEME_STORAGE_KEY,
  THEME_TRANSITION_CLASS,
  getMigratedTheme,
  getThemeCssVariables,
  getThemeOption,
  isDarkPaletteTheme,
  isThemeSelection,
  resolveThemeSelection,
  type AppThemeName,
  type AppThemeSelection,
  type ThemeColorScheme,
} from "@/lib/themes";

type ThemeController = {
  activeTheme: AppThemeName;
  colorScheme: ThemeColorScheme;
  selectedTheme: AppThemeSelection;
  setSelectedTheme: (theme: AppThemeSelection | string) => void;
};

type AppThemeProviderProps = {
  children: ReactNode;
};

const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";
const ThemeContext = createContext<ThemeController | null>(null);

export const ThemeConsumer = ThemeContext.Consumer;

export function AppThemeProvider({ children }: AppThemeProviderProps) {
  const [selectedTheme, setSelectedThemeState] = useState<AppThemeSelection>(
    readStoredThemeSelection,
  );
  const [systemColorScheme, setSystemColorScheme] =
    useState<ThemeColorScheme>(readSystemColorScheme);
  const previousTheme = useRef<AppThemeName | null>(null);

  const activeTheme = resolveThemeSelection(selectedTheme, systemColorScheme);
  const colorScheme = getThemeOption(activeTheme)?.colorScheme ?? "light";

  const setSelectedTheme = useCallback((theme: AppThemeSelection | string) => {
    const nextTheme = normalizeThemeSelection(theme);

    setSelectedThemeState(nextTheme);
    writeStoredThemeSelection(nextTheme);
  }, []);

  useLayoutEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;

    const mediaQuery = window.matchMedia(SYSTEM_DARK_QUERY);
    const updateSystemColorScheme = () => {
      setSystemColorScheme(mediaQuery.matches ? "dark" : "light");
    };

    updateSystemColorScheme();
    mediaQuery.addEventListener("change", updateSystemColorScheme);
    return () => {
      mediaQuery.removeEventListener("change", updateSystemColorScheme);
    };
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

function normalizeThemeSelection(
  theme: AppThemeSelection | string,
): AppThemeSelection {
  const migratedTheme = getMigratedTheme(theme);

  if (migratedTheme) return migratedTheme;
  if (isThemeSelection(theme)) return theme;

  return DEFAULT_THEME_SELECTION;
}

function readStoredThemeSelection(): AppThemeSelection {
  if (typeof window === "undefined") return DEFAULT_THEME_SELECTION;

  try {
    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const selectedTheme = storedTheme
      ? normalizeThemeSelection(storedTheme)
      : DEFAULT_THEME_SELECTION;

    if (storedTheme && storedTheme !== selectedTheme) {
      writeStoredThemeSelection(selectedTheme);
    }

    return selectedTheme;
  } catch {
    return DEFAULT_THEME_SELECTION;
  }
}

function writeStoredThemeSelection(theme: AppThemeSelection) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}

function readSystemColorScheme(): ThemeColorScheme {
  if (typeof window === "undefined" || !window.matchMedia) return "light";

  return window.matchMedia(SYSTEM_DARK_QUERY).matches ? "dark" : "light";
}
