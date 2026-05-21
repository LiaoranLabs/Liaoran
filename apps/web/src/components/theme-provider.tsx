import {
  createContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  DARK_PALETTE_CLASS,
  DEFAULT_THEME,
  SYSTEM_THEME,
  THEME_ATTRIBUTE,
  THEME_STORAGE_KEY,
  THEME_TRANSITION_CLASS,
  getEffectiveTheme,
  getMigratedTheme,
  getThemeCssVariables,
  getThemeOption,
  isDarkPaletteTheme,
  isThemeName,
  type AppThemeName,
  type ThemeColorScheme,
  type ThemeSelection,
} from "@/lib/themes";

type ThemeController = {
  activeTheme: AppThemeName;
  colorScheme: ThemeColorScheme;
  selectedTheme: ThemeSelection;
  setSelectedTheme: (theme: ThemeSelection | string) => void;
};

type AppThemeProviderProps = {
  children: ReactNode;
};

const SYSTEM_COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";
const ThemeContext = createContext<ThemeController | null>(null);

export const ThemeConsumer = ThemeContext.Consumer;

export function AppThemeProvider({ children }: AppThemeProviderProps) {
  const [systemColorScheme, setSystemColorScheme] = useState<ThemeColorScheme>(
    getSystemColorScheme,
  );
  const [selectedTheme, setSelectedThemeState] = useState<ThemeSelection>(
    readStoredThemeSelection,
  );
  const previousTheme = useRef<AppThemeName | null>(null);

  const activeTheme = getEffectiveTheme(selectedTheme, systemColorScheme);
  const colorScheme = getThemeOption(activeTheme)?.colorScheme ?? "light";

  const setSelectedTheme = useCallback((theme: ThemeSelection | string) => {
    const nextTheme = normalizeThemeSelection(theme);

    setSelectedThemeState(nextTheme);
    writeStoredThemeSelection(nextTheme);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;

    const media = window.matchMedia(SYSTEM_COLOR_SCHEME_QUERY);
    const handleChange = () => {
      setSystemColorScheme(getSystemColorScheme());
    };

    media.addEventListener("change", handleChange);
    return () => {
      media.removeEventListener("change", handleChange);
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

function getSystemColorScheme(): ThemeColorScheme {
  if (typeof window === "undefined" || !window.matchMedia) {
    return "light";
  }

  return window.matchMedia(SYSTEM_COLOR_SCHEME_QUERY).matches ? "dark" : "light";
}

function normalizeThemeSelection(theme: ThemeSelection | string): ThemeSelection {
  const migratedTheme = getMigratedTheme(theme);

  if (migratedTheme) return migratedTheme;
  if (theme === SYSTEM_THEME) return SYSTEM_THEME;
  if (isThemeName(theme)) return theme;

  return DEFAULT_THEME;
}

function readStoredThemeSelection(): ThemeSelection {
  if (typeof window === "undefined") return DEFAULT_THEME;

  try {
    const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const selectedTheme = storedTheme
      ? normalizeThemeSelection(storedTheme)
      : DEFAULT_THEME;

    if (storedTheme && storedTheme !== selectedTheme) {
      writeStoredThemeSelection(selectedTheme);
    }

    return selectedTheme;
  } catch {
    return DEFAULT_THEME;
  }
}

function writeStoredThemeSelection(theme: ThemeSelection) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}
