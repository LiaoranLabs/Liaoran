import type {
  AppThemeName,
  AppThemeSelection,
  ThemeColorScheme,
} from "@liaoran/shared/theme";
import {
  APP_THEMES as SHARED_APP_THEMES,
  DEFAULT_THEME,
  DEFAULT_THEME_SELECTION,
  SYSTEM_THEME,
  getMigratedThemeName,
  isThemeName,
  isThemeSelection,
  resolveThemeSelection,
  themes,
} from "@liaoran/shared/theme";
import type { LucideIcon } from "lucide-react";
import { Coffee, Leaf, Monitor, Moon, Sun } from "lucide-react";

export {
  DEFAULT_THEME,
  DEFAULT_THEME_SELECTION,
  SYSTEM_THEME,
  isThemeName,
  isThemeSelection,
  resolveThemeSelection,
  type AppThemeName,
  type AppThemeSelection,
  type ThemeColorScheme,
};

export const THEME_ATTRIBUTE = "data-theme";
export const THEME_STORAGE_KEY = "liaoran-theme";
export const DARK_PALETTE_CLASS = "dark";
export const THEME_TRANSITION_CLASS = "theme-transitioning";

export type ThemeOption = {
  value: AppThemeSelection;
  label: string;
  icon: LucideIcon;
};

export type AppTheme = Omit<ThemeOption, "value"> & {
  value: AppThemeName;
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

export const SYSTEM_THEME_OPTION = {
  value: SYSTEM_THEME,
  label: "System",
  icon: Monitor,
} as const satisfies ThemeOption;

export const THEME_OPTIONS = [
  SYSTEM_THEME_OPTION,
  ...APP_THEMES,
] as const satisfies readonly ThemeOption[];

const THEME_BY_NAME = new Map<AppThemeName, AppTheme>(
  APP_THEMES.map((theme) => [theme.value, theme]),
);
const THEME_SELECTION_BY_NAME = new Map<AppThemeSelection, ThemeOption>(
  THEME_OPTIONS.map((theme) => [theme.value, theme]),
);

export function getMigratedTheme(themeName: string | undefined) {
  return getMigratedThemeName(themeName);
}

export function getThemeOption(themeName: string | undefined) {
  if (isThemeName(themeName)) {
    return THEME_BY_NAME.get(themeName);
  }

  return THEME_BY_NAME.get(DEFAULT_THEME);
}

export function getThemeSelectionOption(themeName: string | undefined) {
  if (isThemeSelection(themeName)) {
    return THEME_SELECTION_BY_NAME.get(themeName);
  }

  return THEME_SELECTION_BY_NAME.get(DEFAULT_THEME_SELECTION);
}

export function getThemeCssVariables(themeName: AppThemeName) {
  return themes[themeName].vars;
}

export function isDarkPaletteTheme(themeName: string | undefined) {
  const theme = isThemeName(themeName) ? THEME_BY_NAME.get(themeName) : undefined;
  return theme?.colorScheme === "dark";
}
