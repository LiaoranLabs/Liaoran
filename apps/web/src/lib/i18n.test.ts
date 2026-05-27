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

  it("translates the local login screen instead of exposing message keys", () => {
    expect(translate("en", "login.title")).toBe("Clear your mind, then delegate");
    expect(translate("en", "login.continue")).toBe("Enter Liaoran");
    expect(translate("zh-CN", "login.title")).toBe("清空大脑，然后交给智能体");
  });

  it("translates the GTD-first inbox onboarding copy", () => {
    expect(translate("en", "onboarding.flow.title")).toBe(
      "Four steps that turn captures into action",
    );
    expect(translate("en", "inbox.liaoran.cta")).toBe("Clarify inbox");
    expect(translate("zh-CN", "onboarding.loop.delegate.title")).toBe("4. 执行");
  });

  it("translates Auto Liaoran task-create copy without GTD wording", () => {
    expect(translate("en", "task.create.autoLiaoran.badge")).toBe("Liaoran");
    expect(translate("zh-CN", "task.create.autoLiaoran.badge")).toBe("了然");
    expect(translate("en", "task.create.autoLiaoran.tooltip")).toBe(
      "Let Liaoran organize after create",
    );
    expect(translate("zh-CN", "task.create.autoLiaoran.tooltip")).toBe(
      "创建后让了然帮你整理",
    );
    expect(translate("zh-CN", "task.create.autoLiaoran.tooltip")).not.toContain(
      "澄清",
    );
  });

  it("translates task-detail Liaoran action copy without GTD wording", () => {
    expect(translate("en", "task.detail.askAi.cta")).toBe("Liaoran");
    expect(translate("zh-CN", "task.detail.askAi.cta")).toBe("了然");
    expect(translate("en", "task.detail.askAi.title")).toBe(
      "Ask Liaoran to organize this task",
    );
    expect(translate("zh-CN", "task.detail.askAi.title")).toBe(
      "让了然帮你整理这个任务",
    );
    expect(translate("zh-CN", "task.detail.askAi.failed")).toBe(
      "了然未能启动",
    );
    expect(translate("en", "task.detail.askAi.title")).not.toContain("Clarify");
    expect(translate("zh-CN", "task.detail.askAi.title")).not.toContain("澄清");
  });

  it("translates the label and context picker copy", () => {
    expect(translate("en", "task.detail.labelPickerPlaceholder")).toBe(
      "Change or add labels…",
    );
    expect(translate("en", "task.detail.contextPickerPlaceholder")).toBe(
      "Change or add contexts…",
    );
    expect(translate("zh-CN", "task.detail.labelPickerPlaceholder")).toBe(
      "更改或添加标签…",
    );
    expect(translate("zh-CN", "task.detail.contextPickerPlaceholder")).toBe(
      "更改或添加情境…",
    );
    expect(translate("en", "labels.delete.permanentConfirm")).toContain(
      "permanently",
    );
    expect(translate("zh-CN", "labels.delete.permanentConfirm")).toContain(
      "永久删除",
    );
  });

  it("uses ordinary-user activity copy for AgentTerminal surfaces", () => {
    expect(translate("en", "terminal.title")).toBe("Agent activity");
    expect(translate("zh-CN", "terminal.title")).toBe("智能体活动");
    expect(translate("en", "terminal.open")).toBe("Open activity");
    expect(translate("zh-CN", "terminal.open")).toBe("打开活动记录");
    expect(translate("en", "terminal.waiting")).toBe("Waiting for activity…");
    expect(translate("zh-CN", "terminal.waiting")).toBe("等待活动更新…");
    expect(translate("en", "terminal.completed")).toBe("Finished.");
    expect(translate("zh-CN", "terminal.completed")).toBe("已完成。");
    expect(translate("en", "task.liaoran.openTerminal")).toBe(
      "View Liaoran activity",
    );
    expect(translate("zh-CN", "task.liaoran.openTerminal")).toBe(
      "查看了然活动",
    );
    expect(translate("en", "task.detail.agentActivity.openTerminal")).toBe(
      "View activity",
    );
    expect(translate("zh-CN", "task.detail.agentActivity.openTerminal")).toBe(
      "查看活动",
    );
  });
});
