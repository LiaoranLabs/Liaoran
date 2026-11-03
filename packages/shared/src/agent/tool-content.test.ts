import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toolDiff, toolTextPreview } from "./tool-content.ts";

describe("bounded tool content", () => {
  it("bounds long lines and multiline payloads without losing access to the rest", () => {
    const longLine = "x".repeat(10_000);
    assert.deepEqual(toolTextPreview(longLine, 12), {
      text: longLine.slice(0, 4800),
      hasMore: true,
    });
    assert.deepEqual(toolTextPreview(longLine, 36), {
      text: longLine,
      hasMore: false,
    });
    assert.deepEqual(toolTextPreview("one\ntwo\nthree", 2), {
      text: "one\ntwo",
      hasMore: true,
    });
  });

  it("preserves both line number sequences when computing a replacement", () => {
    const result = toolDiff("before\nold\nafter", "before\nnew\nafter");
    assert.equal(result.added, 1);
    assert.equal(result.removed, 1);
    assert.deepEqual(result.lines, [
      { type: "unchanged", oldNum: 1, newNum: 1, text: "before" },
      { type: "removed", oldNum: 2, text: "old" },
      { type: "added", newNum: 2, text: "new" },
      { type: "unchanged", oldNum: 3, newNum: 3, text: "after" },
    ]);
  });

  it("caps diff computation for large replacements", () => {
    const result = toolDiff(
      Array(501).fill("old").join("\n"),
      Array(501).fill("new").join("\n"),
    );
    assert.equal(result.approximate, true);
    assert.equal(result.added, 501);
    assert.equal(result.removed, 501);
    assert.equal(result.lines.length, 1002);
  });
});
