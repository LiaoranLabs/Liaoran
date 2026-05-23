const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile capture exposes Auto Liaoran as a localized task chip", () => {
  const capture = readFileSync(resolve(mobileRoot, "app/capture.tsx"), "utf8");
  const badge = readFileSync(
    resolve(mobileRoot, "src/components/auto-liaoran-badge.tsx"),
    "utf8",
  );
  const copy = readFileSync(
    resolve(mobileRoot, "src/lib/auto-liaoran-copy.ts"),
    "utf8",
  );

  assert.match(capture, /AutoLiaoranBadge/);
  const headerStart = capture.indexOf(
    'className="flex-row items-center justify-between px-4 py-3 border-b border-border"',
  );
  const badgeStart = capture.indexOf("<AutoLiaoranBadge");
  const badgeEnd = capture.indexOf("/>", badgeStart);
  const headerBadge = capture.slice(badgeStart, badgeEnd);
  const saveStart = capture.indexOf("Save", badgeEnd);
  const scrollStart = capture.indexOf("<ScrollView");
  assert.ok(headerStart < badgeStart);
  assert.ok(badgeStart < scrollStart);
  assert.ok(badgeStart < saveStart);
  assert.ok(
    badgeStart < capture.indexOf("<TaskMetaRows"),
  );
  assert.match(capture, /<View className="flex-row items-center justify-end gap-2">/);
  assert.match(capture, /size="compact"/);
  assert.ok(
    capture.indexOf("<TaskMetaRows") < capture.indexOf("<AttachmentPickerButton"),
  );
  assert.match(capture, /extraChips=\{\s*<AttachmentPickerButton/);
  assert.match(capture, /splitLabelContextRow/);
  assert.doesNotMatch(headerBadge, /disabled=/);
  assert.match(capture, /const \[autoLiaoran, setAutoLiaoran\] = useState\(false\)/);
  assert.match(capture, /await tx\.isPersisted\.promise/);
  assert.match(capture, /await autoLiaoranQueue\.mutateAsync\(id\)/);
  assert.match(capture, /useAutoLiaoranCopy/);
  assert.match(badge, /accessibilityRole="switch"/);
  assert.match(badge, /size = "default"/);
  assert.match(badge, /min-h-10 gap-1\.5 px-3 py-1\.5/);
  assert.match(badge, /border-primary bg-primary/);
  assert.match(badge, /text-primary-foreground/);
  assert.match(badge, /useAutoLiaoranCopy/);
  assert.match(copy, /"\.\.\/locales"/);
  assert.match(copy, /useI18n/);
  assert.match(copy, /task\.create\.autoLiaoran\.badge/);
  assert.doesNotMatch(copy, /AUTO_LIAORAN_COPY/);
  assert.doesNotMatch(copy, /Intl\.DateTimeFormat/);
  assert.doesNotMatch(copy, /badge: "Liaoran"/);
  assert.doesNotMatch(copy, /badge: "了然"/);
  assert.doesNotMatch(copy, /✦Liaoran/);
  assert.doesNotMatch(copy, /澄清|Clarify|GTD/);
});

test("mobile task detail exposes a localized Liaoran processor button", () => {
  const detail = readFileSync(resolve(mobileRoot, "app/tasks/[id].tsx"), "utf8");
  const hook = readFileSync(
    resolve(mobileRoot, "src/lib/use-auto-liaoran.ts"),
    "utf8",
  );
  const copy = readFileSync(
    resolve(mobileRoot, "src/lib/auto-liaoran-copy.ts"),
    "utf8",
  );

  assert.match(detail, /<TaskDetailLiaoranButton task=\{task\} \/>/);
  assert.doesNotMatch(detail, /!isTerminalStatus\(task\.status\)/);
  assert.match(detail, /useTaskDetailLiaoran/);
  assert.match(detail, /useAutoLiaoranCopy/);
  assert.match(detail, /autoLiaoranCopy\.badge/);
  assert.match(detail, /autoLiaoranCopy\.detailA11y/);
  assert.match(detail, /extraChips=\{<TaskAttachmentPickerChip task=\{task\} \/>}/);
  assert.match(detail, /splitLabelContextRow/);
  assert.match(hook, /source: "task-detail"/);
  assert.match(copy, /task\.detail\.askAi\.title/);
  assert.match(copy, /task\.detail\.askAi\.failed/);
  assert.doesNotMatch(copy, /✦/);
});

test("mobile has a shared-locale i18n provider and language settings route", () => {
  const layout = readFileSync(resolve(mobileRoot, "app/_layout.tsx"), "utf8");
  const i18n = readFileSync(resolve(mobileRoot, "src/lib/i18n.tsx"), "utf8");
  const locales = readFileSync(
    resolve(mobileRoot, "src/locales/index.ts"),
    "utf8",
  );
  const settings = readFileSync(
    resolve(mobileRoot, "app/(tabs)/settings.tsx"),
    "utf8",
  );
  const language = readFileSync(
    resolve(mobileRoot, "app/settings/language.tsx"),
    "utf8",
  );

  assert.match(layout, /<I18nProvider>/);
  assert.match(locales, /@liaoran\/shared\/locales/);
  assert.match(i18n, /SecureStore/);
  assert.match(i18n, /translate\(locale, key\)/);
  assert.match(settings, /router\.push\("\/settings\/language"\)/);
  assert.match(settings, /t\("settings\.title"\)/);
  assert.match(language, /setLocale\(value\)/);
  assert.match(language, /t\("settings\.mobile\.chooseLanguage"\)/);
});
