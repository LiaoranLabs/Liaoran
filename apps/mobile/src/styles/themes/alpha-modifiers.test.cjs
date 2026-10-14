const assert = require("node:assert/strict");
const { readFileSync, readdirSync } = require("node:fs");
const { join, relative, resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../../..");

function colorsWithoutAlpha() {
  const names = new Set();
  const walk = (colors, prefix) => {
    for (const [key, value] of Object.entries(colors)) {
      const name = key === "DEFAULT" ? prefix : prefix ? `${prefix}-${key}` : key;
      if (typeof value === "string") {
        if (!value.includes("<alpha-value>")) names.add(name);
      } else {
        walk(value, name);
      }
    }
  };
  walk(require(join(mobileRoot, "tailwind.config.js")).theme.extend.colors, "");
  return names;
}

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("opacity modifiers are only used on colors that support <alpha-value>", () => {
  const unsupported = colorsWithoutAlpha();
  const pattern =
    /(?<![\w-])(?:bg|text|border(?:-[xytrbl])?|ring|divide|fill|stroke|outline|decoration|placeholder|from|via|to|shadow)-([a-z][a-z0-9-]*)\/\d+/g;
  const violations = [];
  for (const file of ["src", "app"].flatMap((dir) => sourceFiles(join(mobileRoot, dir)))) {
    for (const [match, color] of readFileSync(file, "utf8").matchAll(pattern)) {
      if (unsupported.has(color)) violations.push(`${relative(mobileRoot, file)}: ${match}`);
    }
  }
  assert.deepEqual(violations, []);
});
