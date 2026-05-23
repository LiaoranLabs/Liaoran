const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("date sheet passes shared theme colors to the native date picker", () => {
  const source = readFileSync(
    resolve(mobileRoot, "src/components/date-sheet.tsx"),
    "utf8",
  );

  assert.match(source, /ThemeConsumer/);
  assert.match(source, /theme\?\.datePickerVariant/);
  assert.match(source, /themeVariant=\{theme\?\.datePickerVariant\}/);
  assert.match(source, /accentColor=\{colors\?\.primary\}/);
  assert.match(source, /textColor=\{colors\?\.foreground\}/);
  assert.match(source, /positiveButton=\{\{ textColor: colors\?\.primary \}\}/);
  assert.match(source, /negativeButton=\{\{ textColor: colors\?\.mutedForeground \}\}/);
  assert.match(source, /backgroundColor: colors\.background/);
  assert.match(source, /const pickerKey = `\$\{mode\}-\$\{theme\?\.name \?\? "default"\}`/);
  assert.doesNotMatch(source, /theme\s*[=!]==?\s*["']dark["']/);
});
