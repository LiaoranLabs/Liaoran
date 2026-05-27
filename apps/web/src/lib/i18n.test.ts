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
        "onboarding.flow.title",
        "inbox.liaoran.cta",
        "onboarding.loop.delegate.title",
      ] as const) {
        const value = translate(locale, key);
        expect(value).not.toBe(key);
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("translates Auto Liaoran task-create copy without GTD wording", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      expect(translate(locale, "task.create.autoLiaoran.badge")).not.toBe(
        "task.create.autoLiaoran.badge",
      );
      expect(translate(locale, "task.create.autoLiaoran.tooltip")).not.toBe(
        "task.create.autoLiaoran.tooltip",
      );
    }
    expect(translate("en", "task.create.autoLiaoran.tooltip")).not.toContain(
      "Clarify",
    );
    expect(translate("zh-CN", "task.create.autoLiaoran.tooltip")).not.toContain(
      "澄清",
    );
  });

  it("translates task-detail Liaoran action copy without GTD wording", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      expect(translate(locale, "task.detail.askAi.cta")).not.toBe(
        "task.detail.askAi.cta",
      );
      expect(translate(locale, "task.detail.askAi.title")).not.toBe(
        "task.detail.askAi.title",
      );
      expect(translate(locale, "task.detail.askAi.failed")).not.toBe(
        "task.detail.askAi.failed",
      );
    }
    expect(translate("en", "task.detail.askAi.title")).not.toContain("Clarify");
    expect(translate("zh-CN", "task.detail.askAi.title")).not.toContain("澄清");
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
        "task.detail.agentActivity.openTerminal",
      ] as const) {
        expect(translate(locale, key)).not.toBe(key);
      }
    }
  });
});
