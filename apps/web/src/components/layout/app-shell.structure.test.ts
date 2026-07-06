import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const sourceRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

async function listTsxFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return listTsxFiles(fullPath);
      if (!entry.name.endsWith(".tsx") || entry.name.endsWith(".test.tsx")) {
        return [];
      }
      return [fullPath];
    }),
  );
  return files.flat();
}

describe("AppShell overlays", () => {
  it("mounts the task detail dialog globally so header notifications work on every route", async () => {
    const files = await listTsxFiles(sourceRoot);
    const mountedIn: string[] = [];

    for (const file of files) {
      const source = await readFile(file, "utf8");
      if (/<TaskDetailDialog\b/.test(source)) {
        mountedIn.push(path.relative(sourceRoot, file));
      }
    }

    expect(mountedIn.sort()).toEqual(["components/layout/app-shell.tsx"]);
  });
});
