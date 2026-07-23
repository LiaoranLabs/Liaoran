import { describe, expect, it } from "vitest";

import { getPreferredLocale } from "@/locales";
import { translate } from "./i18n";

describe("i18n", () => {
  it("maps browser zh locales to the Simplified Chinese dictionary", () => {
    expect(getPreferredLocale("zh")).toBe("zh-CN");
    expect(getPreferredLocale("zh-TW")).toBe("zh-CN");
  });

  it("returns real copy instead of message keys for key local surfaces", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      for (const key of [
        "header.signOut",
        "projects.title",
        "login.title",
        "login.continue",
        "inbox.empty.title",
        "inbox.empty.description",
      ] as const) {
        const value = translate(locale, key);
        expect(value).not.toBe(key);
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });


  it("translates the label and context picker copy", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      expect(translate(locale, "task.detail.labelPickerPlaceholder")).not.toBe(
        "task.detail.labelPickerPlaceholder",
      );
      expect(translate(locale, "task.detail.contextPickerPlaceholder")).not.toBe(
        "task.detail.contextPickerPlaceholder",
      );
    }
    expect(translate("en", "labels.delete.permanentConfirm")).not.toBe(
      "labels.delete.permanentConfirm",
    );
    expect(translate("zh-CN", "labels.delete.permanentConfirm")).not.toBe(
      "labels.delete.permanentConfirm",
    );
  });

  it("uses ordinary-user activity copy for AgentTerminal surfaces", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      for (const key of [
        "terminal.title",
        "terminal.open",
        "terminal.waiting",
        "terminal.completed",
        "task.liaoran.openTerminal",
      ] as const) {
        expect(translate(locale, key)).not.toBe(key);
      }
    }
  });
});
