// @ts-nocheck -- shared package lint currently lacks node:test type globals.
import assert from "node:assert/strict";
import test from "node:test";

import { getPreferredLocale, translate } from "./index.ts";

test("shared locales expose Auto Liaoran copy for web and mobile", () => {
  assert.equal(translate("en", "task.create.autoLiaoran.badge"), "Liaoran");
  assert.equal(translate("zh-CN", "task.create.autoLiaoran.badge"), "了然");
  assert.equal(
    translate("en", "task.detail.askAi.title"),
    "Ask Liaoran to organize this task",
  );
  assert.equal(
    translate("zh-CN", "task.detail.askAi.title"),
    "让了然帮你整理这个任务",
  );
  assert.equal(
    translate("zh-CN", "task.detail.askAi.failed"),
    "了然未能启动",
  );
  assert.equal(
    translate("en", "task.detail.liaoran.reviewReady"),
    "Liaoran finished. Review the changes.",
  );
  assert.equal(
    translate("zh-CN", "task.detail.liaoran.reviewReady"),
    "Liaoran 已完成，请复核变更。",
  );
  assert.equal(translate("en", "task.list.reviewReady"), "Review");
  assert.equal(translate("zh-CN", "task.list.reviewReady"), "待复核");
  assert.equal(
    translate("en", "settings.mobile.chooseLanguage"),
    "Choose language",
  );
  assert.equal(translate("zh-CN", "settings.mobile.chooseLanguage"), "选择语言");
});

test("shared locales map browser zh tags to Simplified Chinese", () => {
  assert.equal(getPreferredLocale("zh-Hans-CN"), "zh-CN");
  assert.equal(getPreferredLocale("en-US"), "en");
});
