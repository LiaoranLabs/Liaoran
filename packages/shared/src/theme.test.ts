import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_THEME_SELECTION,
  SYSTEM_THEME,
  isThemeSelection,
  resolveThemeSelection,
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
