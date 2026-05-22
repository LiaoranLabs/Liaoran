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
  assert.match(capture, /const \[autoLiaoran, setAutoLiaoran\] = useState\(false\)/);
  assert.match(capture, /await tx\.isPersisted\.promise/);
  assert.match(capture, /await autoLiaoranQueue\.mutateAsync\(id\)/);
  assert.match(badge, /accessibilityRole="switch"/);
  assert.match(badge, /AUTO_LIAORAN_COPY/);
  assert.match(copy, /badge: "Liaoran"/);
  assert.match(copy, /badge: "了然"/);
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
  assert.match(detail, /!isTerminalStatus\(task\.status\)/);
  assert.match(detail, /useTaskDetailLiaoran/);
  assert.match(detail, /autoLiaoranLabel\(\)/);
  assert.match(detail, /autoLiaoranDetailAccessibilityLabel\(\)/);
  assert.match(hook, /source: "task-detail"/);
  assert.match(copy, /detailA11y: "Ask Liaoran to organize this task"/);
  assert.match(copy, /detailA11y: "让了然帮你整理这个任务"/);
  assert.doesNotMatch(copy, /✦/);
});
