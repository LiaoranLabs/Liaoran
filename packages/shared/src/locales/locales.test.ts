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
    "onboarding.subtitle",
    "onboarding.liaoran.title",
    "onboarding.liaoran.body",
    "onboarding.loop.clarify.body",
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
    "liaoran.bell.title",
    "liaoran.bell.empty",
  ] as const;

  for (const key of keys) {
    assert.doesNotMatch(translate("zh-CN", key), /Liaoran/);
    assert.match(translate("zh-CN", key), /了然/);
  }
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

test("shared locales expose landing homepage copy", () => {
  assert.equal(translate("zh-CN", "landing.hero.title"), "了然，让生活更简单");
  assert.equal(translate("en", "landing.hero.title"), "Liaoran, Get Things Done");
  assert.equal(translate("zh-CN", "landing.cta.signedOut"), "开始使用了然");
  assert.equal(translate("en", "landing.cta.signedOut"), "Get started");
  assert.equal(translate("zh-CN", "landing.cta.signedIn"), "打开了然");
  assert.equal(translate("en", "landing.cta.signedIn"), "Open Liaoran");

  const enComparison = [
    translate("en", "landing.compare.listApps"),
    translate("en", "landing.compare.gtdApps"),
    translate("en", "landing.compare.notesApps"),
    translate("en", "landing.compare.liaoran"),
  ].join(" ");
  const zhComparison = [
    translate("zh-CN", "landing.compare.listApps"),
    translate("zh-CN", "landing.compare.gtdApps"),
    translate("zh-CN", "landing.compare.notesApps"),
    translate("zh-CN", "landing.compare.liaoran"),
  ].join(" ");

  for (const competitor of [
    "Todoist",
    "Things",
    "OmniFocus",
    "Nirvana",
    "Amplenote",
    "Notion",
    "Obsidian",
  ]) {
    assert.match(enComparison, new RegExp(competitor));
    assert.match(zhComparison, new RegExp(competitor));
  }

  assert.doesNotMatch(enComparison, /Mind Like Water/);
  assert.doesNotMatch(zhComparison, /Mind Like Water/);
});
