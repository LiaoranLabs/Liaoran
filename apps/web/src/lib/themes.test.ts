import { describe, expect, it } from "vitest";

import {
  APP_THEMES,
  DEFAULT_THEME,
  THEME_OPTIONS,
  getThemeOption,
  isDarkPaletteTheme,
} from "./themes";

describe("theme configuration", () => {
  it("exposes named app themes instead of binary light/dark theme names", () => {
    expect(DEFAULT_THEME).toBe("midnight");
    expect(APP_THEMES.map((theme) => theme.value)).toEqual([
      "daylight",
      "midnight",
      "sepia",
      "forest",
    ]);
    expect(APP_THEMES.map((theme) => theme.value)).not.toContain("dark");
    expect(THEME_OPTIONS.map((theme) => theme.label)).not.toContain("System");
  });

  it("looks up active theme metadata without relying on a dark theme name", () => {
    expect(getThemeOption("forest")?.label).toBe("Forest");
    expect(getThemeOption("system")?.label).toBe("Midnight");
    expect(isDarkPaletteTheme("midnight")).toBe(true);
    expect(isDarkPaletteTheme("forest")).toBe(false);
  });
});
