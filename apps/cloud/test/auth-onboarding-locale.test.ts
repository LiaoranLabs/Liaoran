import { describe, expect, it } from "vitest";

import {
  getOnboardingLocale,
  getSelectedAppLocale,
} from "../src/routes/auth";

describe("getOnboardingLocale", () => {
  it("prefers the selected app locale over Accept-Language", () => {
    const headers = new Headers({
      "x-liaoran-locale": "zh-CN",
      "accept-language": "en-US,en;q=0.9",
    });

    expect(getOnboardingLocale(headers)).toBe("zh-CN");
    expect(getSelectedAppLocale(headers)).toBe("zh-CN");
  });

  it("falls back to Accept-Language for older clients", () => {
    const headers = new Headers({ "accept-language": "zh-Hans-CN" });

    expect(getOnboardingLocale(headers)).toBe("zh-CN");
  });

  it.each(["", "unsupported-locale"])(
    "ignores an invalid selected locale %j",
    (selected) => {
      const headers = new Headers({
        "x-liaoran-locale": selected,
        "accept-language": "zh-Hans-CN",
      });

      expect(getOnboardingLocale(headers)).toBe("zh-CN");
      expect(getSelectedAppLocale(headers)).toBeNull();
    },
  );

  it("uses the default locale when no signal exists", () => {
    expect(getOnboardingLocale(new Headers())).toBe("en");
    expect(getSelectedAppLocale(new Headers())).toBeNull();
  });
});
