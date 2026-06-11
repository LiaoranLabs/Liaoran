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

  it("does not collect files pasted into text editing controls", () => {
    const pasted = file("screenshot.png", "image/png");
    const textarea = { nodeName: "TEXTAREA", parentElement: null };
    const input = { nodeName: "INPUT", parentElement: null };
    const contentEditable = {
      nodeName: "DIV",
      isContentEditable: true,
      parentElement: null,
    };

    for (const target of [textarea, input, contentEditable]) {
      expect(
        collectClipboardFiles(
          { files: [pasted], items: [] },
          target as unknown as EventTarget,
        ),
      ).toEqual([]);
    }
  });
});
