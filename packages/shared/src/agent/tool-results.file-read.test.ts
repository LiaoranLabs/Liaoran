import assert from "node:assert/strict";
import test from "node:test";

import {
  formatFileReadText,
  parseFileReadResult,
} from "./tool-results.ts";

test("parses and formats a line-numbered text read", () => {
  const raw = JSON.stringify({
    path: "/notes/plan.md",
    content: "1\t# Plan\n2\t\n3\t- item",
    totalLines: 3,
  });
  const parsed = parseFileReadResult(raw);
  assert.ok(parsed && parsed.kind === "text");
  assert.equal(
    formatFileReadText(parsed),
    "/notes/plan.md · 3 lines\n1  # Plan\n2  \n3  - item",
  );
});

test("shows the range for offset/limit reads and pads line numbers", () => {
  const parsed = parseFileReadResult(
    JSON.stringify({
      path: "/a.log",
      content: "98\tx\n99\ty\n100\tz",
      totalLines: 250,
      fromLine: 98,
      toLine: 100,
    }),
  );
  assert.ok(parsed && parsed.kind === "text");
  assert.equal(
    formatFileReadText(parsed),
    "/a.log · lines 98–100 of 250\n 98  x\n 99  y\n100  z",
  );
});

test("formats error and media reads as one-line text", () => {
  const error = parseFileReadResult(
    JSON.stringify({ error: "File not found: /x" }),
  );
  assert.ok(error && error.kind === "error");
  assert.equal(formatFileReadText(error), "File not found: /x");

  const image = parseFileReadResult(
    JSON.stringify({
      kind: "image",
      path: "/pic.png",
      name: "pic.png",
      mediaType: "image/png",
      sizeBytes: 2048,
    }),
  );
  assert.ok(image && image.kind === "image");
  assert.equal(
    formatFileReadText(image),
    "/pic.png (image/png, 2.0 KB) — sent to the model",
  );
});

test("returns null for non-read payloads and plain text", () => {
  assert.equal(parseFileReadResult("plain output"), null);
  assert.equal(
    parseFileReadResult(JSON.stringify({ kind: "tasks_list", tasks: [] })),
    null,
  );
});
