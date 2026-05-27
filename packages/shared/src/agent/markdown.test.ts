import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { looksLikeMarkdown } from "./markdown.ts";

describe("looksLikeMarkdown", () => {
  it("detects common markdown block syntax", () => {
    assert.equal(looksLikeMarkdown("# Plan\n\nShip it."), true);
    assert.equal(looksLikeMarkdown("- Check mobile terminal\n- Verify output"), true);
    assert.equal(looksLikeMarkdown("> Keep this note visible"), true);
    assert.equal(
      looksLikeMarkdown("```ts\nconst done = true;\n```"),
      true,
    );
  });

  it("detects common inline markdown syntax", () => {
    assert.equal(looksLikeMarkdown("Use **bold** when it matters."), true);
    assert.equal(looksLikeMarkdown("Open [docs](https://example.com)."), true);
    assert.equal(looksLikeMarkdown("Run `tsc --noEmit`."), true);
  });

  it("detects simple markdown tables", () => {
    assert.equal(
      looksLikeMarkdown("| Name | Status |\n| --- | --- |\n| App | Done |"),
      true,
    );
  });

  it("does not treat plain prose and version numbers as markdown", () => {
    assert.equal(looksLikeMarkdown("I found the next action."), false);
    assert.equal(looksLikeMarkdown("Release 1.2.3 is ready."), false);
    assert.equal(looksLikeMarkdown("Use * only if needed."), false);
    assert.equal(looksLikeMarkdown(""), false);
  });
});
