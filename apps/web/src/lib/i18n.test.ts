import { describe, expect, it } from "vitest";

import { getPreferredLocale } from "@/locales";
import { translate } from "./i18n";

describe("i18n", () => {
  it("maps browser zh locales to the Simplified Chinese dictionary", () => {
    expect(getPreferredLocale("zh")).toBe("zh-CN");
    expect(getPreferredLocale("zh-TW")).toBe("zh-CN");
  });

  it("returns translated copy for each supported locale", () => {
    expect(translate("en", "header.signOut")).toBe("Sign out");
    expect(translate("zh-CN", "header.signOut")).toBe("退出登录");
    expect(translate("en", "projects.title")).toBe("Projects");
    expect(translate("zh-CN", "projects.title")).toBe("项目");
  });
});
