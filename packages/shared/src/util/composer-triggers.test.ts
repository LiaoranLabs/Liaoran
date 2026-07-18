import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyComposerTrigger,
  detectComposerTrigger,
  filterComposerCandidates,
} from "./composer-triggers.ts";

describe("detectComposerTrigger", () => {
  it("detects @ at the start and mid-text after whitespace", () => {
    assert.deepEqual(detectComposerTrigger("@bu", 3), {
      kind: "mention",
      start: 0,
      query: "bu",
    });
    assert.deepEqual(detectComposerTrigger("hi @小秘", 6), {
      kind: "mention",
      start: 3,
      query: "小秘",
    });
  });

  it("detects / for skills", () => {
    assert.deepEqual(detectComposerTrigger("run /dep", 8), {
      kind: "skill",
      start: 4,
      query: "dep",
    });
  });

  it("ignores mid-word triggers (emails, URLs)", () => {
    assert.equal(detectComposerTrigger("mail ann@example", 16), null);
    assert.equal(detectComposerTrigger("see https://x", 13), null);
  });

  it("closes once the query contains whitespace", () => {
    assert.equal(detectComposerTrigger("@ann done", 9), null);
  });

  it("uses the cursor, not the end of text", () => {
    const text = "@ann tail";
    assert.deepEqual(detectComposerTrigger(text, 4), {
      kind: "mention",
      start: 0,
      query: "ann",
    });
  });
});

describe("applyComposerTrigger", () => {
  it("replaces trigger+query and moves the cursor after the space", () => {
    const trigger = detectComposerTrigger("hi @bu tail", 6);
    assert.ok(trigger);
    const result = applyComposerTrigger("hi @bu tail", 6, trigger, "Butler");
    assert.equal(result.text, "hi @Butler  tail");
    assert.equal(result.cursor, "hi @Butler ".length);
  });

  it("re-reads the trigger character for skills", () => {
    const trigger = detectComposerTrigger("/dep", 4);
    assert.ok(trigger);
    const result = applyComposerTrigger("/dep", 4, trigger, "deploy");
    assert.equal(result.text, "/deploy ");
  });
});

describe("filterComposerCandidates", () => {
  const names = ["Butler", "Builder", "小秘书", "Archivist"];
  it("prefers prefix matches over substring matches", () => {
    assert.deepEqual(
      filterComposerCandidates(names, "bu", (n) => n),
      ["Butler", "Builder"],
    );
    assert.deepEqual(
      filterComposerCandidates(names, "chi", (n) => n),
      ["Archivist"],
    );
  });
  it("returns everything (capped) on an empty query", () => {
    assert.deepEqual(
      filterComposerCandidates(names, "", (n) => n),
      names,
    );
  });
});
