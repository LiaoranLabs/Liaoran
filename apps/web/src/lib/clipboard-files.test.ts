import { describe, expect, it } from "vitest";

import { collectClipboardFiles } from "./clipboard-files";

function file(name: string, type = "text/plain"): File {
  return new File(["content"], name, { type });
}

describe("collectClipboardFiles", () => {
  it("uses files exposed directly by the clipboard", () => {
    const pasted = file("notes.txt");

    const files = collectClipboardFiles({
      files: [pasted],
      items: [],
    });

    expect(files).toEqual([pasted]);
  });

  it("falls back to file clipboard items for pasted screenshots", () => {
    const screenshot = file("screenshot.png", "image/png");

    const files = collectClipboardFiles({
      files: [],
      items: [
        {
          kind: "file",
          getAsFile: () => screenshot,
        },
        {
          kind: "string",
          getAsFile: () => null,
        },
      ],
    });

    expect(files).toEqual([screenshot]);
  });

  it("ignores text-only clipboard contents", () => {
    const files = collectClipboardFiles({
      files: [],
      items: [
        {
          kind: "string",
          getAsFile: () => null,
        },
      ],
    });

    expect(files).toEqual([]);
  });
});
