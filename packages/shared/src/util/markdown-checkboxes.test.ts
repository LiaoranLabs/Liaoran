import assert from "node:assert/strict";
import test from "node:test";

import { toggleMarkdownTaskCheckboxAtLine } from "./markdown-checkboxes.ts";

test("flips the checkbox on the given 1-based source line", () => {
  const source = "# Plan\n\n- [ ] first\n- [x] second";
  assert.equal(
    toggleMarkdownTaskCheckboxAtLine(source, 3),
    "# Plan\n\n- [x] first\n- [x] second",
  );
  assert.equal(
    toggleMarkdownTaskCheckboxAtLine(source, 4),
    "# Plan\n\n- [ ] first\n- [ ] second",
  );
});

test("handles nested, ordered, uppercase, and blockquoted items", () => {
  assert.equal(
    toggleMarkdownTaskCheckboxAtLine("1. [X] top\n   - [ ] nested", 1),
    "1. [ ] top\n   - [ ] nested",
  );
  assert.equal(
    toggleMarkdownTaskCheckboxAtLine("1. [X] top\n   - [ ] nested", 2),
    "1. [X] top\n   - [x] nested",
  );
  assert.equal(
    toggleMarkdownTaskCheckboxAtLine("> - [ ] quoted", 1),
    "> - [x] quoted",
  );
});

test("returns null when the line is not a task item", () => {
  assert.equal(toggleMarkdownTaskCheckboxAtLine("- [ ] only", 2), null);
  assert.equal(toggleMarkdownTaskCheckboxAtLine("plain text", 1), null);
  assert.equal(toggleMarkdownTaskCheckboxAtLine("- [ ] only", 0), null);
});
