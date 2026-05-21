import type {
  AppThemeName,
  ThemeColorScheme,
  ThemeSelection,
} from "@liaoran/shared/theme";
import {
  APP_THEMES as SHARED_APP_THEMES,
  DEFAULT_THEME,
  SYSTEM_THEME,
  getEffectiveThemeName,
  getMigratedThemeName,
  isThemeName,
  themes,
} from "@liaoran/shared/theme";
import type { LucideIcon } from "lucide-react";
import { Coffee, Leaf, Monitor, Moon, Sun } from "lucide-react";

export {
  DEFAULT_THEME,
  SYSTEM_THEME,
  isThemeName,
  type AppThemeName,
  type ThemeColorScheme,
  type ThemeSelection,
};

export const THEME_ATTRIBUTE = "data-theme";
export const THEME_STORAGE_KEY = "liaoran-theme";
export const DARK_PALETTE_CLASS = "dark";
export const THEME_TRANSITION_CLASS = "theme-transitioning";

export type ThemeOption = {
  value: string;
  label: string;
  icon: LucideIcon;
};

export type AppTheme = ThemeOption & {
  colorScheme: ThemeColorScheme;
};

const THEME_ICON_BY_NAME = {
  daylight: Sun,
  midnight: Moon,
  sepia: Coffee,
  forest: Leaf,
} as const satisfies Record<AppThemeName, LucideIcon>;

export const APP_THEMES = SHARED_APP_THEMES.map((theme) => ({
  ...theme,
  icon: THEME_ICON_BY_NAME[theme.value],
})) as readonly AppTheme[];

export const THEME_OPTIONS = [
  { value: SYSTEM_THEME, label: "System", icon: Monitor },
  ...APP_THEMES,
] as const satisfies readonly ThemeOption[];

const THEME_BY_NAME = new Map<AppThemeName, AppTheme>(
  APP_THEMES.map((theme) => [theme.value, theme]),
);

export function getEffectiveTheme(
  selectedTheme: string | undefined,
  systemTheme: ThemeColorScheme | undefined,
): AppThemeName {
  return getEffectiveThemeName(selectedTheme, systemTheme);
}

export function getMigratedTheme(themeName: string | undefined) {
  return getMigratedThemeName(themeName);
}

export function getThemeOption(themeName: string | undefined) {
  if (themeName === SYSTEM_THEME) {
    return THEME_OPTIONS[0];
  }

  if (isThemeName(themeName)) {
    return THEME_BY_NAME.get(themeName);
  }

  return THEME_BY_NAME.get(DEFAULT_THEME);
}

export function getThemeCssVariables(themeName: AppThemeName) {
  return themes[themeName].vars;
}

export function isDarkPaletteTheme(themeName: string | undefined) {
  const theme = isThemeName(themeName) ? THEME_BY_NAME.get(themeName) : undefined;
  return theme?.colorScheme === "dark";
}
