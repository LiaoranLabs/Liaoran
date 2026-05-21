import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { themes, type AppThemeName } from "@liaoran/shared/theme";

const appRoot = process.cwd();
const srcRoot = join(appRoot, "src");
const themesRoot = join(appRoot, "../../packages/shared/src/styles/themes");

const sourceExtensions = new Set([".ts", ".tsx", ".css"]);
const sourceSkipSegments = new Set(["node_modules", "dist"]);
const themeFiles = [
  { fileName: "light.css", themeName: "daylight" },
  { fileName: "dark.css", themeName: "midnight" },
  { fileName: "sepia.css", themeName: "sepia" },
  { fileName: "forest.css", themeName: "forest" },
] as const satisfies readonly {
  fileName: string;
  themeName: AppThemeName;
}[];

const colorUtilityPattern =
  /(?:^|[\s"`'])(?:[a-z-]+:)*(?:bg|text|border(?:-[trblxy])?|ring|fill|stroke|divide|from|via|to|shadow)-((?:(?:amber|blue|cyan|emerald|green|indigo|orange|pink|purple|red|sky|slate|violet|yellow|zinc|gray)-[0-9]{2,3})|(?:white|black))(?:\/(?:\[[^\]]+\]|[0-9]{1,3}))?/g;
const darkColorVariantPattern =
  /(?:^|[\s"`'])dark:(?:bg|text|border(?:-[trblxy])?|ring|fill|stroke|divide|from|via|to|shadow)-[^\s"`']+/g;

function readFiles(root: string): Array<{ path: string; content: string }> {
  return readdirSync(root).flatMap((entry) => {
    const path = join(root, entry);
    const stat = statSync(path);

    if (stat.isDirectory()) {
      return sourceSkipSegments.has(entry) ? [] : readFiles(path);
    }

    if (![...sourceExtensions].some((extension) => path.endsWith(extension))) {
      return [];
    }

    return [{ path, content: readFileSync(path, "utf8") }];
  });
}

function collectPaletteUtilityUsages() {
  const usages: string[] = [];

  for (const file of readFiles(srcRoot)) {
    if (/\.test\.[cm]?[tj]sx?$/.test(file.path)) {
      continue;
    }

    for (const match of file.content.matchAll(colorUtilityPattern)) {
      usages.push(`${relative(srcRoot, file.path)}: ${match[0].trim()}`);
    }
  }

  return usages;
}

function collectTokenVariableNames() {
  const tokenMap = readFileSync(join(themesRoot, "tokens.css"), "utf8");
  const variables = new Set<string>();

  for (const match of tokenMap.matchAll(/var\(--([a-z0-9-]+)\)/g)) {
    variables.add(match[1]);
  }

  return [...variables].sort();
}

function collectThemeFileVariables(fileName: string) {
  const content = readFileSync(join(themesRoot, fileName), "utf8");
  const variables: Record<string, string> = {};

  for (const match of content.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    variables[`--${match[1]}`] = match[2].trim();
  }

  return variables;
}

function collectInlineColorLiterals() {
  const matches: string[] = [];

  for (const file of readFiles(srcRoot)) {
    if (/\.test\.[cm]?[tj]sx?$/.test(file.path)) {
      continue;
    }

    const colorLiterals = file.content.match(/#[0-9a-fA-F]{3,8}|rgba?\(/g);

    if (colorLiterals) {
      matches.push(`${relative(srcRoot, file.path)}: ${colorLiterals.join(", ")}`);
    }
  }

  return matches;
}

function collectDarkColorVariants() {
  const matches: string[] = [];

  for (const file of readFiles(srcRoot)) {
    if (/\.test\.[cm]?[tj]sx?$/.test(file.path)) {
      continue;
    }

    for (const match of file.content.matchAll(darkColorVariantPattern)) {
      matches.push(`${relative(srcRoot, file.path)}: ${match[0].trim()}`);
    }
  }

  return matches;
}

describe("theme color contract", () => {
  const themeVariables = collectTokenVariableNames();

  it("keeps app code on semantic color utilities", () => {
    expect(collectPaletteUtilityUsages()).toEqual([]);
  });

  it("defines every token variable in each theme file", () => {
    const missingByTheme = Object.fromEntries(
      themeFiles.map(({ fileName }) => {
        const content = readFileSync(join(themesRoot, fileName), "utf8");
        const missing = themeVariables.filter(
          (variable) => !content.includes(`--${variable}:`)
        );

        return [relative(themesRoot, join(themesRoot, fileName)), missing];
      })
    );

    expect(missingByTheme).toEqual(
      Object.fromEntries(themeFiles.map(({ fileName }) => [fileName, []]))
    );
  });

  it("keeps shared runtime variables in sync with CSS theme files", () => {
    const driftByTheme = Object.fromEntries(
      themeFiles.map(({ fileName, themeName }) => {
        const fileVariables = collectThemeFileVariables(fileName);
        const sharedVariables = themes[themeName].vars;
        const mismatched = Object.entries(fileVariables)
          .filter(([name, value]) => sharedVariables[name] !== value)
          .map(([name]) => name);
        const extraShared = Object.keys(sharedVariables).filter(
          (name) => !(name in fileVariables)
        );

        return [fileName, { mismatched, extraShared }];
      })
    );

    expect(driftByTheme).toEqual(
      Object.fromEntries(
        themeFiles.map(({ fileName }) => [
          fileName,
          { mismatched: [], extraShared: [] },
        ])
      )
    );
  });

  it("keeps component color literals inside theme files", () => {
    expect(collectInlineColorLiterals()).toEqual([]);
  });

  it("keeps dark/light branching out of component color classes", () => {
    expect(collectDarkColorVariants()).toEqual([]);
  });
});
