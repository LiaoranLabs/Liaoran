const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

function findTextInputBlocks(source) {
  return source.match(/<TextInput(?=\s)[\s\S]*?\/>/g) ?? [];
}

function hasExplicitReadableTextSize(block) {
  if (/\bfontSize:\s*(1[6-9]|[2-9]\d)\b/.test(block)) return true;
  return /\btext-(base|lg|xl|2xl|3xl|4xl)\b/.test(block);
}

test("RNW task row swipe leaves vertical scrolling under browser control", () => {
  const source = readMobileSource("src/components/task-row.tsx");

  assert.match(source, /<PanGestureHandler[\s\S]*touchAction="pan-y"/);
});

test("RNW text inputs keep at least a 16px focus size", () => {
  const files = [
    "app/(auth)/login.tsx",
    "app/agents/[id].tsx",
    "app/agents/tasks/[agentTaskId]/terminal.tsx",
    "app/capture.tsx",
    "app/filter.tsx",
    "app/manage-projects.tsx",
    "app/tasks/[id].tsx",
    "src/components/filterable-list-header.tsx",
    "src/components/label-picker-sheet.tsx",
  ];
  const offenders = [];

  for (const file of files) {
    const source = readMobileSource(file);
    for (const block of findTextInputBlocks(source)) {
      if (/fontSize:\s*(?:[1-9]|1[0-5])\b/.test(block)) {
        offenders.push(`${file}: explicit fontSize below 16`);
        continue;
      }
      if (!hasExplicitReadableTextSize(block)) {
        offenders.push(`${file}: TextInput missing a 16px+ text size`);
      }
    }
  }

  assert.deepEqual(offenders, []);
});
