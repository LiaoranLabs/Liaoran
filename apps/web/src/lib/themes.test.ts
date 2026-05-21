import { describe, expect, it } from "vitest";

import {
  APP_THEMES,
  DEFAULT_THEME,
  SYSTEM_THEME,
  getEffectiveTheme,
  getThemeOption,
  isDarkPaletteTheme,
} from "./themes";

describe("theme configuration", () => {
  it("exposes named app themes instead of binary light/dark theme names", () => {
    expect(DEFAULT_THEME).toBe("midnight");
    expect(SYSTEM_THEME).toBe("system");
    expect(APP_THEMES.map((theme) => theme.value)).toEqual([
      "daylight",
      "midnight",
      "sepia",
      "forest",
    ]);
    expect(APP_THEMES.map((theme) => theme.value)).not.toContain("dark");
  });

  it("maps system color-scheme preferences to named app themes", () => {
    expect(getEffectiveTheme("system", "dark")).toBe("midnight");
    expect(getEffectiveTheme("system", "light")).toBe("daylight");
    expect(getEffectiveTheme("sepia", "dark")).toBe("sepia");
  });

  it("looks up active theme metadata without relying on a dark theme name", () => {
    expect(getThemeOption("forest")?.label).toBe("Forest");
    expect(isDarkPaletteTheme("midnight")).toBe(true);
    expect(isDarkPaletteTheme("forest")).toBe(false);
  });
});
