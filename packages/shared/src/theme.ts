import { WEB_THEME_VARS } from "./web-theme-vars.ts";

export { WEB_THEME_VARS } from "./web-theme-vars.ts";

/**
 * Shared named theme registry for web and mobile.
 *
 * `vars` is the full web-authored CSS variable contract used by the web
 * runtime. `nativeVars` and the plain JS color buckets are React Native-safe
 * adapters for NativeWind and native props that cannot consume web-only color
 * functions such as `oklch()` or `color-mix()`.
 */

export const DEFAULT_THEME = "midnight";
export const SYSTEM_THEME = "system";
export const DEFAULT_THEME_SELECTION = SYSTEM_THEME;
export const THEME_STORAGE_KEY = "liaoran-mobile-theme";

export type ThemeColorScheme = "light" | "dark";
export type AppThemeName = "daylight" | "midnight" | "sepia" | "forest";
export type SystemThemeName = typeof SYSTEM_THEME;
export type AppThemeSelection = AppThemeName | SystemThemeName;

export interface ThemeOption {
  value: AppThemeName;
  label: string;
  colorScheme: ThemeColorScheme;
}

export interface ThemeColors {
  background: string;
  foreground: string;
  card: string;
  border: string;
  mutedForeground: string;
  primary: string;
  primaryForeground: string;
  destructive: string;
  completeAction: string;
  completeActionForeground: string;
  statusInfoAction: string;
  statusWarningAction: string;
  filePreview: string;
  filePreviewForeground: string;
  htmlPreview: string;
  overlay: string;
}

/** Semantic color with a readable foreground, subtle background, and border. */
export interface StatusColor {
  fg: string;
  bg: string;
  border: string;
}

export interface ThemeStatus {
  danger: StatusColor;
  warning: StatusColor;
  success: StatusColor;
  info: StatusColor;
  discussion: StatusColor;
  thinking: StatusColor;
  neutral: StatusColor;
}

export interface Theme {
  name: AppThemeName;
  label: string;
  colorScheme: ThemeColorScheme;
  /** Full web CSS variables mirrored from packages/shared/src/styles/themes/*.css. */
  vars: Record<string, string>;
  /** React Native-safe variables for NativeWind utilities. */
  nativeVars: Record<string, string>;
  /** Plain colors for RN native props. */
  colors: ThemeColors;
  /** General semantic buckets. */
  status: ThemeStatus;
  /** Task workflow status tones. */
  taskStatus: Record<string, StatusColor>;
  priority: Record<"urgent" | "high" | "medium" | "low", StatusColor>;
  energy: Record<"high" | "medium" | "low", StatusColor>;
  due: Record<"overdue" | "today", StatusColor>;
  recurrence: StatusColor;
  review: StatusColor;
  completeAction: StatusColor;
  terminal: {
    prompt: string;
    command: string;
    output: string;
    error: string;
    warning: string;
    thinking: string;
    muted: string;
  };
  statusBarStyle: "light" | "dark";
  datePickerVariant: "light" | "dark";
}

export const APP_THEMES = [
  { value: "daylight", label: "Daylight", colorScheme: "light" },
  { value: "midnight", label: "Midnight", colorScheme: "dark" },
  { value: "sepia", label: "Sepia", colorScheme: "light" },
  { value: "forest", label: "Forest", colorScheme: "light" },
] as const satisfies readonly ThemeOption[];

/** rgba(...) with its alpha halved; non-rgba values pass through. */
function halveAlpha(color: string): string {
  const m = color.match(
    /^rgba\((\s*\d+\s*),(\s*\d+\s*),(\s*\d+\s*),\s*([\d.]+)\s*\)$/,
  );
  if (!m) return color;
  return `rgba(${m[1].trim()}, ${m[2].trim()}, ${m[3].trim()}, ${Number(m[4]) / 2})`;
}

function tone(fg: string, bg: string, border: string): StatusColor {
  return { fg, bg, border };
}

function nativeToneVars(name: string, value: StatusColor) {
  return {
    [`--${name}`]: value.fg,
    [`--${name}-foreground`]: value.fg,
    [`--${name}-bg`]: value.bg,
    [`--${name}-bg-subtle`]: value.bg,
    [`--${name}-bg-hover`]: value.bg,
    [`--${name}-border`]: value.border,
    [`--${name}-border-strong`]: value.border,
  };
}

function nativeWorkStatusVars(name: string, value: StatusColor) {
  return {
    [`--status-${name}`]: value.fg,
    [`--status-${name}-foreground`]: value.fg,
    [`--status-${name}-bg`]: value.bg,
    [`--status-${name}-border`]: value.border,
    [`--status-${name}-header-from`]: value.bg,
    [`--status-${name}-header-via`]: value.bg,
  };
}

function buildNativeVars(
  theme: Omit<Theme, "vars" | "nativeVars">,
): Record<string, string> {
  const {
    colors,
    completeAction,
    due,
    energy,
    priority,
    recurrence,
    review,
    status,
    taskStatus,
    terminal,
  } = theme;

  return {
    "--background": colors.background,
    "--foreground": colors.foreground,
    "--card": colors.card,
    "--card-foreground": colors.foreground,
    "--popover": colors.card,
    "--popover-foreground": colors.foreground,
    "--primary": colors.primary,
    "--primary-foreground": colors.primaryForeground,
    "--secondary": status.neutral.bg,
    "--secondary-foreground": colors.foreground,
    "--muted": status.neutral.bg,
    "--muted-foreground": colors.mutedForeground,
    "--accent": status.neutral.bg,
    "--accent-foreground": colors.foreground,
    "--destructive": colors.destructive,
    "--destructive-foreground": colors.primaryForeground,
    "--border": colors.border,
    // Section/list dividers at half the border strength. Derived here so
    // every theme (and the native vars() injection, which is the ONLY
    // variable source on mobile) gets it automatically.
    "--hairline": halveAlpha(colors.border),
    "--input": colors.border,
    "--ring": colors.primary,
    "--overlay": colors.overlay,
    "--file-preview": colors.filePreview,
    "--file-preview-foreground": colors.filePreviewForeground,
    "--html-preview": colors.htmlPreview,
    "--surface-inverse": colors.foreground,
    "--surface-inverse-foreground": colors.background,
    "--elevation-shadow": colors.overlay,

    ...nativeToneVars("success", status.success),
    ...nativeToneVars("warning", status.warning),
    ...nativeToneVars("danger", status.danger),
    ...nativeToneVars("info", status.info),
    ...nativeToneVars("discussion", status.discussion),
    ...nativeToneVars("thinking", status.thinking),
    ...nativeToneVars("neutral", status.neutral),
    "--thinking-muted": status.thinking.fg,
    "--neutral-muted": status.neutral.fg,
    "--neutral-bg-strong": status.neutral.bg,

    ...nativeWorkStatusVars("inbox", taskStatus.inbox),
    ...nativeWorkStatusVars("next", taskStatus.next),
    ...nativeWorkStatusVars("scheduled", taskStatus.scheduled),
    ...nativeWorkStatusVars("waiting", taskStatus.waiting),
    ...nativeWorkStatusVars("in-progress", taskStatus.in_progress),
    ...nativeWorkStatusVars("blocked", taskStatus.blocked),
    ...nativeWorkStatusVars("someday", taskStatus.someday),
    ...nativeWorkStatusVars("reference", taskStatus.reference),
    ...nativeWorkStatusVars("done", taskStatus.done),
    ...nativeWorkStatusVars("archived", taskStatus.archived),

    "--priority-urgent": priority.urgent.fg,
    "--priority-urgent-bg": priority.urgent.bg,
    "--priority-urgent-border": priority.urgent.border,
    "--priority-high": priority.high.fg,
    "--priority-high-bg": priority.high.bg,
    "--priority-high-border": priority.high.border,
    "--priority-medium": priority.medium.fg,
    "--priority-medium-bg": priority.medium.bg,
    "--priority-medium-border": priority.medium.border,
    "--priority-low": priority.low.fg,
    "--priority-low-bg": priority.low.bg,
    "--priority-low-border": priority.low.border,

    "--energy-high": energy.high.fg,
    "--energy-high-bg": energy.high.bg,
    "--energy-medium": energy.medium.fg,
    "--energy-medium-bg": energy.medium.bg,
    "--energy-low": energy.low.fg,
    "--energy-low-bg": energy.low.bg,
    "--due-overdue": due.overdue.bg,
    "--due-overdue-bg": due.overdue.bg,
    "--due-overdue-foreground": due.overdue.fg,
    "--due-overdue-border": due.overdue.border,
    "--due-today": due.today.bg,
    "--due-today-bg": due.today.bg,
    "--due-today-foreground": due.today.fg,
    "--due-today-border": due.today.border,
    "--recurrence": recurrence.fg,
    "--recurrence-bg": recurrence.bg,
    "--recurrence-border": recurrence.border,
    "--review": review.fg,
    "--review-bg": review.bg,
    "--review-border": review.border,
    "--complete-action": completeAction.fg,
    "--complete-action-foreground": colors.completeActionForeground,
    "--complete-action-hover": completeAction.fg,

    "--terminal-prompt": terminal.prompt,
    "--terminal-command": terminal.command,
    "--terminal-output": terminal.output,
    "--terminal-error": terminal.error,
    "--terminal-warning": terminal.warning,
    "--terminal-thinking": terminal.thinking,
    "--terminal-muted": terminal.muted,
  };
}

function createTheme(theme: Omit<Theme, "vars" | "nativeVars">): Theme {
  return {
    ...theme,
    vars: { ...WEB_THEME_VARS[theme.name] },
    nativeVars: buildNativeVars(theme),
  };
}

function buildStatus(status: ThemeStatus) {
  return {
    inbox: status.neutral,
    next: status.info,
    scheduled: status.discussion,
    waiting: status.thinking,
    in_progress: status.warning,
    blocked: status.danger,
    someday: status.neutral,
    reference: status.neutral,
    done: status.success,
    archived: status.neutral,
  };
}

const daylightStatus: ThemeStatus = {
  danger: tone("#b91c1c", "rgba(239, 68, 68, 0.10)", "rgba(239, 68, 68, 0.30)"),
  warning: tone("#b45309", "rgba(245, 158, 11, 0.10)", "rgba(245, 158, 11, 0.30)"),
  success: tone("#047857", "rgba(16, 185, 129, 0.10)", "rgba(16, 185, 129, 0.30)"),
  info: tone("#1d4ed8", "rgba(59, 130, 246, 0.10)", "rgba(59, 130, 246, 0.30)"),
  discussion: tone("#0369a1", "rgba(14, 165, 233, 0.10)", "rgba(14, 165, 233, 0.30)"),
  thinking: tone("#6d28d9", "rgba(139, 92, 246, 0.10)", "rgba(139, 92, 246, 0.30)"),
  neutral: tone("#475569", "rgba(100, 116, 139, 0.10)", "rgba(100, 116, 139, 0.30)"),
};

const midnightStatus: ThemeStatus = {
  danger: tone("#f87171", "rgba(248, 113, 113, 0.10)", "rgba(248, 113, 113, 0.30)"),
  warning: tone("#fbbf24", "rgba(251, 191, 36, 0.10)", "rgba(251, 191, 36, 0.30)"),
  success: tone("#34d399", "rgba(52, 211, 153, 0.10)", "rgba(52, 211, 153, 0.30)"),
  info: tone("#93c5fd", "rgba(147, 197, 253, 0.10)", "rgba(147, 197, 253, 0.30)"),
  discussion: tone("#38bdf8", "rgba(56, 189, 248, 0.10)", "rgba(56, 189, 248, 0.30)"),
  thinking: tone("#a78bfa", "rgba(167, 139, 250, 0.10)", "rgba(167, 139, 250, 0.30)"),
  neutral: tone("#94a3b8", "rgba(148, 163, 184, 0.10)", "rgba(148, 163, 184, 0.30)"),
};

const sepiaStatus: ThemeStatus = {
  danger: tone("#9a3412", "rgba(194, 65, 12, 0.10)", "rgba(194, 65, 12, 0.30)"),
  warning: tone("#875016", "rgba(185, 112, 43, 0.10)", "rgba(185, 112, 43, 0.30)"),
  success: tone("#47672b", "rgba(95, 127, 58, 0.10)", "rgba(95, 127, 58, 0.30)"),
  info: tone("#3e568a", "rgba(88, 111, 165, 0.10)", "rgba(88, 111, 165, 0.30)"),
  discussion: tone("#2f626b", "rgba(63, 120, 131, 0.10)", "rgba(63, 120, 131, 0.30)"),
  thinking: tone("#624674", "rgba(122, 90, 145, 0.10)", "rgba(122, 90, 145, 0.30)"),
  neutral: tone("#4f3c2a", "rgba(128, 102, 77, 0.10)", "rgba(128, 102, 77, 0.30)"),
};

const forestStatus: ThemeStatus = {
  danger: tone("#a02323", "rgba(199, 47, 47, 0.10)", "rgba(199, 47, 47, 0.30)"),
  warning: tone("#7d4d0e", "rgba(165, 106, 24, 0.10)", "rgba(165, 106, 24, 0.30)"),
  success: tone("#23633b", "rgba(47, 125, 76, 0.10)", "rgba(47, 125, 76, 0.30)"),
  info: tone("#2a5a82", "rgba(59, 111, 158, 0.10)", "rgba(59, 111, 158, 0.30)"),
  discussion: tone("#1e646c", "rgba(41, 124, 133, 0.10)", "rgba(41, 124, 133, 0.30)"),
  thinking: tone("#55437f", "rgba(105, 84, 154, 0.10)", "rgba(105, 84, 154, 0.30)"),
  neutral: tone("#3c493f", "rgba(101, 118, 107, 0.10)", "rgba(101, 118, 107, 0.30)"),
};

const daylightDueOverdue = tone("#991b1b", "#fef2f2", "#fecaca");
const midnightDueOverdue = tone("#fca5a5", "#2a1517", "#7f1d1d");
const sepiaDueOverdue = tone("#9a3412", "#f6e2d6", "#dda891");
const forestDueOverdue = tone("#a02323", "#f3dddd", "#d89a9a");

export const themes: Record<AppThemeName, Theme> = {
  daylight: createTheme({
    name: "daylight",
    label: "Daylight",
    colorScheme: "light",
    colors: {
      background: "#ffffff",
      foreground: "#0f1011",
      card: "#fafafa",
      border: "rgba(0, 0, 0, 0.08)",
      mutedForeground: "#52525b",
      primary: "#5e6ad2",
      primaryForeground: "#ffffff",
      destructive: "#ef4444",
      completeAction: daylightStatus.success.fg,
      completeActionForeground: "#ffffff",
      statusInfoAction: daylightStatus.info.fg,
      statusWarningAction: daylightStatus.warning.fg,
      filePreview: "#18181b",
      filePreviewForeground: "#f4f4f5",
      htmlPreview: "#ffffff",
      overlay: "rgba(15, 16, 17, 0.50)",
    },
    status: daylightStatus,
    taskStatus: buildStatus(daylightStatus),
    priority: {
      urgent: daylightStatus.danger,
      high: daylightStatus.warning,
      medium: daylightStatus.neutral,
      low: daylightStatus.neutral,
    },
    energy: {
      high: daylightStatus.warning,
      medium: daylightStatus.neutral,
      low: daylightStatus.neutral,
    },
    due: {
      overdue: daylightDueOverdue,
      today: daylightStatus.warning,
    },
    recurrence: daylightStatus.success,
    review: daylightStatus.success,
    completeAction: daylightStatus.success,
    terminal: {
      prompt: "#15803d",
      command: "#1d4ed8",
      output: "#047857",
      error: daylightStatus.danger.fg,
      warning: daylightStatus.warning.fg,
      thinking: daylightStatus.thinking.fg,
      muted: "#64748b",
    },
    statusBarStyle: "dark",
    datePickerVariant: "light",
  }),
  midnight: createTheme({
    name: "midnight",
    label: "Midnight",
    colorScheme: "dark",
    colors: {
      background: "#0f1011",
      foreground: "#f7f8f8",
      card: "#191a1b",
      border: "rgba(255, 255, 255, 0.08)",
      mutedForeground: "#8a8f98",
      primary: "#5e6ad2",
      primaryForeground: "#ffffff",
      destructive: "#ef4444",
      completeAction: midnightStatus.success.fg,
      completeActionForeground: "#07110d",
      statusInfoAction: midnightStatus.info.fg,
      statusWarningAction: midnightStatus.warning.fg,
      filePreview: "#09090b",
      filePreviewForeground: "#f4f4f5",
      htmlPreview: "#ffffff",
      overlay: "rgba(0, 0, 0, 0.50)",
    },
    status: midnightStatus,
    taskStatus: buildStatus(midnightStatus),
    priority: {
      urgent: midnightStatus.danger,
      high: midnightStatus.warning,
      medium: midnightStatus.neutral,
      low: midnightStatus.neutral,
    },
    energy: {
      high: midnightStatus.warning,
      medium: midnightStatus.neutral,
      low: midnightStatus.neutral,
    },
    due: {
      overdue: midnightDueOverdue,
      today: midnightStatus.warning,
    },
    recurrence: midnightStatus.success,
    review: midnightStatus.success,
    completeAction: midnightStatus.success,
    terminal: {
      prompt: "#22c55e",
      command: midnightStatus.info.fg,
      output: midnightStatus.success.fg,
      error: midnightStatus.danger.fg,
      warning: midnightStatus.warning.fg,
      thinking: midnightStatus.thinking.fg,
      muted: "#8a8f98",
    },
    statusBarStyle: "light",
    datePickerVariant: "dark",
  }),
  sepia: createTheme({
    name: "sepia",
    label: "Sepia",
    colorScheme: "light",
    colors: {
      background: "#fbf6ec",
      foreground: "#2a2118",
      card: "#fffaf2",
      border: "rgba(80, 52, 25, 0.14)",
      mutedForeground: "#6c5843",
      primary: "#9a5b22",
      primaryForeground: "#fff8ed",
      destructive: "#c2410c",
      completeAction: sepiaStatus.success.fg,
      completeActionForeground: "#fff8ed",
      statusInfoAction: sepiaStatus.info.fg,
      statusWarningAction: sepiaStatus.warning.fg,
      filePreview: "#241a12",
      filePreviewForeground: "#fff8ed",
      htmlPreview: "#fffaf2",
      overlay: "rgba(42, 33, 24, 0.50)",
    },
    status: sepiaStatus,
    taskStatus: buildStatus(sepiaStatus),
    priority: {
      urgent: sepiaStatus.danger,
      high: sepiaStatus.warning,
      medium: sepiaStatus.neutral,
      low: sepiaStatus.neutral,
    },
    energy: {
      high: sepiaStatus.warning,
      medium: sepiaStatus.neutral,
      low: sepiaStatus.neutral,
    },
    due: {
      overdue: sepiaDueOverdue,
      today: sepiaStatus.warning,
    },
    recurrence: sepiaStatus.success,
    review: sepiaStatus.success,
    completeAction: sepiaStatus.success,
    terminal: {
      prompt: sepiaStatus.success.fg,
      command: sepiaStatus.info.fg,
      output: sepiaStatus.success.fg,
      error: sepiaStatus.danger.fg,
      warning: sepiaStatus.warning.fg,
      thinking: sepiaStatus.thinking.fg,
      muted: "#6c5843",
    },
    statusBarStyle: "dark",
    datePickerVariant: "light",
  }),
  forest: createTheme({
    name: "forest",
    label: "Forest",
    colorScheme: "light",
    colors: {
      background: "#f3f8f2",
      foreground: "#162219",
      card: "#fbfdf8",
      border: "rgba(27, 64, 35, 0.13)",
      mutedForeground: "#536458",
      primary: "#2f7d4c",
      primaryForeground: "#f5fff8",
      destructive: "#dc2626",
      completeAction: forestStatus.success.fg,
      completeActionForeground: "#f5fff8",
      statusInfoAction: forestStatus.info.fg,
      statusWarningAction: forestStatus.warning.fg,
      filePreview: "#19231c",
      filePreviewForeground: "#f5fff8",
      htmlPreview: "#fbfdf8",
      overlay: "rgba(22, 34, 25, 0.50)",
    },
    status: forestStatus,
    taskStatus: buildStatus(forestStatus),
    priority: {
      urgent: forestStatus.danger,
      high: forestStatus.warning,
      medium: forestStatus.neutral,
      low: forestStatus.neutral,
    },
    energy: {
      high: forestStatus.warning,
      medium: forestStatus.neutral,
      low: forestStatus.neutral,
    },
    due: {
      overdue: forestDueOverdue,
      today: forestStatus.warning,
    },
    recurrence: forestStatus.success,
    review: forestStatus.success,
    completeAction: forestStatus.success,
    terminal: {
      prompt: forestStatus.success.fg,
      command: forestStatus.info.fg,
      output: forestStatus.success.fg,
      error: forestStatus.danger.fg,
      warning: forestStatus.warning.fg,
      thinking: forestStatus.thinking.fg,
      muted: "#536458",
    },
    statusBarStyle: "dark",
    datePickerVariant: "light",
  }),
};

export function isThemeName(value: string | undefined): value is AppThemeName {
  return value != null && value in themes;
}

export function isThemeSelection(
  value: string | undefined,
): value is AppThemeSelection {
  return value === SYSTEM_THEME || isThemeName(value);
}



export function resolveSystemThemeName(
  colorScheme: ThemeColorScheme | string | null | undefined,
): AppThemeName {
  return colorScheme === "dark" ? "midnight" : "daylight";
}

export function resolveThemeSelection(
  selection: AppThemeSelection,
  systemColorScheme: ThemeColorScheme | string | null | undefined,
): AppThemeName {
  return selection === SYSTEM_THEME
    ? resolveSystemThemeName(systemColorScheme)
    : selection;
}
