// @ts-nocheck -- shared package lint currently lacks node:test type globals.
import assert from "node:assert/strict";
import test from "node:test";

import { getPreferredLocale, translate } from "./index.ts";

test("shared locales expose localized brand names", () => {
  assert.equal(translate("en", "brand.displayName"), "Liaoran");
  assert.equal(translate("zh-CN", "brand.displayName"), "了然");
  assert.equal(translate("en", "brand.agentName"), "Liaoran");
  assert.equal(translate("zh-CN", "brand.agentName"), "了然");
});

test("Simplified Chinese product and persona copy uses the Chinese brand", () => {
  const keys = [
    "auth.signInTitle",
    "auth.signUpTitle",
    "login.logoAlt",
    "login.title",
    "login.continue",
    "inbox.empty.description",
    "inbox.sample.kicker",
    "inbox.sample.description",
    "inbox.sample.cleared",
    "task.detail.askAi.fallbackName",
    "task.detail.liaoranSetup.title",
    "task.detail.liaoranSetup.description",
    "task.detail.liaoranSetup.createTitle",
    "task.detail.liaoranSetup.createDescription",
    "task.detail.liaoranSetup.createCta",
    "task.detail.liaoranSetup.selectDescription",
    "task.detail.liaoranSetup.selectCta",
    "task.liaoran.diff.label",
    "task.detail.liaoran.banner",
    "task.detail.liaoran.reviewReady",
    "liaoran.bell.empty",
  ] as const;

  for (const key of keys) {
    assert.doesNotMatch(translate("zh-CN", key), /Liaoran/);
    assert.match(translate("zh-CN", key), /了然/);
  }
});

test("notification bell title stays generic", () => {
  assert.equal(translate("en", "liaoran.bell.title"), "Notifications");
  assert.equal(translate("zh-CN", "liaoran.bell.title"), "通知");
});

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
    "了然已完成，请复核变更。",
  );
  assert.equal(translate("en", "task.list.reviewReady"), "Review");
  assert.equal(translate("zh-CN", "task.list.reviewReady"), "待复核");
  assert.equal(
    translate("en", "settings.mobile.chooseLanguage"),
    "Choose language",
  );
  assert.equal(translate("zh-CN", "settings.mobile.chooseLanguage"), "选择语言");
  assert.equal(translate("en", "settings.mobile.version"), "Version");
  assert.equal(translate("zh-CN", "settings.mobile.version"), "版本");
});

test("Simplified Chinese uses natural copy for project sections", () => {
  const sectionKeys = [
    "mobile.meta.noSection",
    "mobile.sheet.section",
    "mobile.sheet.noSections",
    "mobile.sheet.pickProjectFirst",
    "task.detail.section",
  ] as const;

  assert.equal(translate("zh-CN", "mobile.meta.noSection"), "无分组");
  assert.equal(translate("zh-CN", "mobile.sheet.section"), "分组");
  assert.equal(translate("zh-CN", "task.detail.section"), "分组");
  for (const key of sectionKeys) {
    assert.doesNotMatch(translate("zh-CN", key), /区块/);
  }
});

test("shared locales map browser zh tags to Simplified Chinese", () => {
  assert.equal(getPreferredLocale("zh-Hans-CN"), "zh-CN");
  assert.equal(getPreferredLocale("en-US"), "en");
});

test("plan-gate question keeps its {label} placeholder in every locale", () => {
  // planGateUserQuestion interpolates via String.replace("{label}", …),
  // which silently no-ops if a translation drops the placeholder — the
  // user would see a question missing the feature name.
  for (const locale of ["en", "zh-CN"] as const) {
    assert.match(translate(locale, "agent.planGate.question"), /\{label\}/);
  }
});
