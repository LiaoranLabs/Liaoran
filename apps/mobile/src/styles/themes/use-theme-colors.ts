import { useColorScheme } from "nativewind";
import { themes, type Theme, type ThemeColors } from "./colors";

/** The active theme bundle. Use this for any value that flips by theme. */
export function useTheme(): Theme {
  const { colorScheme } = useColorScheme();
  return colorScheme === "light" ? themes.light : themes.dark;
}

/**
 * Hex values for the active theme — for RN native props that can't
 * read CSS variables (`lucide` `color`, `ActivityIndicator`,
 * `Tabs.tabBarStyle`, `placeholderTextColor`, etc.). Use `className`
 * with NativeWind utilities everywhere else.
 *
 * Shortcut for `useTheme().colors`.
 */
export function useThemeColors(): ThemeColors {
  return useTheme().colors;
}
