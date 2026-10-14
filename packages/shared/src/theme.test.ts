import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_THEME_SELECTION,
  SYSTEM_THEME,
  isThemeSelection,
  resolveThemeSelection,
  themes,
} from "./theme.ts";

describe("theme selection", () => {
  it("defaults to the system theme selection", () => {
    assert.equal(DEFAULT_THEME_SELECTION, SYSTEM_THEME);
    assert.equal(isThemeSelection(SYSTEM_THEME), true);
  });

  it("resolves the system selection from the OS color scheme", () => {
    assert.equal(resolveThemeSelection(SYSTEM_THEME, "dark"), "midnight");
    assert.equal(resolveThemeSelection(SYSTEM_THEME, "light"), "daylight");
  });

  it("keeps explicit theme selections independent from the OS color scheme", () => {
    assert.equal(resolveThemeSelection("forest", "dark"), "forest");
    assert.equal(resolveThemeSelection("midnight", "light"), "midnight");
  });
});

describe("native theme vars", () => {
  it("exposes rgb channels for colors used with opacity modifiers", () => {
    for (const theme of Object.values(themes)) {
      for (const name of ["card", "primary", "destructive", "muted-foreground"]) {
        assert.match(theme.nativeVars[`--${name}-rgb`], /^\d{1,3} \d{1,3} \d{1,3}$/);
      }
    }
  });
});
