/**
 * Single source of truth for all theme-derived values on mobile.
 *
 * React Native has no document cascade, so CSS variables (`:root { --x }`)
 * can't be inherited; NativeWind needs them injected on a node via
 * `vars()`. Native props (`StatusBar.style`, `Stack.contentStyle`,
 * `DateTimePicker.themeVariant`, lucide `color`, etc.) can't read
 * CSS variables at all and need plain JS values.
 *
 * Every value that flips between themes lives here. Components should
 * read it via `useTheme()` (or the colors-only shortcut `useThemeColors()`)
 * — never branch on `colorScheme === "light"` themselves.
 */

export type ThemeName = "light" | "dark";

export interface ThemeColors {
  background: string;
  foreground: string;
  card: string;
  border: string;
  mutedForeground: string;
  primary: string;
  destructive: string;
}

/** A tinted status color — solid `fg` for text/icons, alpha-mixed
 *  `bg` and `border` for chip/banner surfaces. */
export interface StatusColor {
  fg: string;
  bg: string;
  border: string;
}

/**
 * Semantic status set. Used by priority chips, due-date tiers, agent
 * task status, banners, etc. — anywhere a color carries *meaning*
 * rather than being part of the theme's neutral surface.
 */
export interface ThemeStatus {
  danger: StatusColor;   // urgent / error / destructive-tinted
  warning: StatusColor;  // today / in-progress / high priority
  success: StatusColor;  // completed / running ok
  info: StatusColor;     // next week / scheduled
  accent: StatusColor;   // weekend / special
  neutral: StatusColor;  // low / medium priority, no value
}

export interface Theme {
  name: ThemeName;
  /** CSS variables for `vars()` injection on the root view. */
  vars: Record<string, string>;
  /** Hex values for RN native props. */
  colors: ThemeColors;
  /** Semantic status colors for chips/banners. */
  status: ThemeStatus;
  /** `expo-status-bar` `style` prop. */
  statusBarStyle: "light" | "dark";
  /** `@react-native-community/datetimepicker` `themeVariant` prop (iOS). */
  datePickerVariant: "light" | "dark";
}

const LIGHT_COLORS: ThemeColors = {
  background: "#ffffff",
  foreground: "#0f1011",
  card: "#fafafa",
  border: "rgba(0, 0, 0, 0.08)",
  mutedForeground: "#52525b",
  primary: "#5e6ad2",
  destructive: "#ef4444",
};

const DARK_COLORS: ThemeColors = {
  background: "#0f1011",
  foreground: "#f7f8f8",
  card: "#191a1b",
  border: "rgba(255, 255, 255, 0.08)",
  mutedForeground: "#8a8f98",
  primary: "#5e6ad2",
  destructive: "#ef4444",
};

/**
 * Status palette — identical in light/dark. Tinted colors stay
 * visually distinct on both white and dark backgrounds because the
 * `bg`/`border` use alpha rather than a solid swatch.
 *
 * Exported as a module-level const so module-scope color tables
 * (e.g. `STATUS_STYLE` in task-row.tsx) can reference it without
 * needing a React hook.
 */
export const STATUS_COLORS: ThemeStatus = {
  danger: {
    fg: "#f87171",
    bg: "rgba(248, 113, 113, 0.10)",
    border: "rgba(248, 113, 113, 0.30)",
  },
  warning: {
    fg: "#fbbf24",
    bg: "rgba(251, 191, 36, 0.10)",
    border: "rgba(251, 191, 36, 0.30)",
  },
  success: {
    fg: "#34d399",
    bg: "rgba(52, 211, 153, 0.10)",
    border: "rgba(52, 211, 153, 0.30)",
  },
  info: {
    fg: "#93c5fd",
    bg: "rgba(147, 197, 253, 0.10)",
    border: "rgba(147, 197, 253, 0.30)",
  },
  accent: {
    fg: "#a78bfa",
    bg: "rgba(167, 139, 250, 0.10)",
    border: "rgba(167, 139, 250, 0.30)",
  },
  neutral: {
    fg: "#94a3b8",
    bg: "rgba(148, 163, 184, 0.10)",
    border: "rgba(148, 163, 184, 0.30)",
  },
};

export const themes: Record<ThemeName, Theme> = {
  light: {
    name: "light",
    vars: {
      "--background": "#ffffff",
      "--foreground": "#0f1011",
      "--card": "#fafafa",
      "--card-foreground": "#0f1011",
      "--popover": "#ffffff",
      "--popover-foreground": "#0f1011",
      "--primary": "#5e6ad2",
      "--primary-foreground": "#ffffff",
      "--secondary": "#f4f4f5",
      "--secondary-foreground": "#18181b",
      "--muted": "#f4f4f5",
      "--muted-foreground": "#52525b",
      "--accent": "#f4f4f5",
      "--accent-foreground": "#18181b",
      "--destructive": "#ef4444",
      "--destructive-foreground": "#ffffff",
      "--border": "rgba(0, 0, 0, 0.08)",
      "--input": "rgba(0, 0, 0, 0.08)",
      "--ring": "#7170ff",
    },
    colors: LIGHT_COLORS,
    status: STATUS_COLORS,
    statusBarStyle: "dark",
    datePickerVariant: "light",
  },
  dark: {
    name: "dark",
    vars: {
      "--background": "#0f1011",
      "--foreground": "#f7f8f8",
      "--card": "#191a1b",
      "--card-foreground": "#f7f8f8",
      "--popover": "#191a1b",
      "--popover-foreground": "#f7f8f8",
      "--primary": "#5e6ad2",
      "--primary-foreground": "#ffffff",
      "--secondary": "#28282c",
      "--secondary-foreground": "#d0d6e0",
      "--muted": "#28282c",
      "--muted-foreground": "#8a8f98",
      "--accent": "#28282c",
      "--accent-foreground": "#d0d6e0",
      "--destructive": "#ef4444",
      "--destructive-foreground": "#ffffff",
      "--border": "rgba(255, 255, 255, 0.08)",
      "--input": "rgba(255, 255, 255, 0.08)",
      "--ring": "#7170ff",
    },
    colors: DARK_COLORS,
    status: STATUS_COLORS,
    statusBarStyle: "light",
    datePickerVariant: "dark",
  },
};
