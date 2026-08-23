import { describe, expect, it } from "vitest";

import { inferResponseLanguageFromText } from "../src/lib/agent-language";

describe("scheduled response-language marker", () => {
  it.each([
    ["en", "English"],
    ["zh-CN", "Simplified Chinese (zh-CN)"],
    ["fr-FR", "fr-FR"],
    ["ar-EG", "ar-EG"],
  ])("uses declared BCP-47 locale %s", (locale, expected) => {
    expect(
      inferResponseLanguageFromText(
        `Task instructions in any language\n<!-- liaoran:response-language=${locale} -->`,
      ),
    ).toBe(expected);
  });

  it("falls back to text inference when an edited marker is invalid", () => {
    expect(
      inferResponseLanguageFromText(
        "请处理这条任务\n<!-- liaoran:response-language=not_a_locale -->",
      ),
    ).toBe("Simplified Chinese (zh-CN)");
  });
});
