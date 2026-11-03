import assert from "node:assert/strict";
import test from "node:test";

import { parseFileReadResult } from "./tool-results.ts";

test("parses a line-numbered text read", () => {
  const raw = JSON.stringify({
    path: "/notes/plan.md",
    content: "1\t# Plan\n2\t\n3\t- item",
    totalLines: 3,
  });
  const parsed = parseFileReadResult(raw);
  assert.ok(parsed && parsed.kind === "text");
  assert.equal(parsed.path, "/notes/plan.md");
  assert.equal(parsed.content, "1\t# Plan\n2\t\n3\t- item");
  assert.equal(parsed.totalLines, 3);
});

test("preserves offset/limit ranges", () => {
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
  assert.equal(parsed.fromLine, 98);
  assert.equal(parsed.toLine, 100);
  assert.equal(parsed.totalLines, 250);
});

test("parses error and media reads", () => {
  const error = parseFileReadResult(
    JSON.stringify({ error: "File not found: /x" }),
  );
  assert.ok(error && error.kind === "error");
  assert.equal(error.error, "File not found: /x");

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
  assert.equal(image.path, "/pic.png");
  assert.equal(image.mediaType, "image/png");
  assert.equal(image.sizeBytes, 2048);
});

test("returns null for non-read payloads and plain text", () => {
  assert.equal(parseFileReadResult("plain output"), null);
  assert.equal(
    parseFileReadResult(JSON.stringify({ kind: "tasks_list", tasks: [] })),
    null,
  );
});
