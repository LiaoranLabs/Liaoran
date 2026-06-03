const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("mobile task descriptions guess markdown before choosing a renderer", () => {
  const source = readMobileSource("app/tasks/[id].tsx");

  assert.match(source, /import \{ looksLikeMarkdown \} from "@liaoran\/shared\/agent\/markdown";/);
  assert.match(source, /import \{ MarkdownViewer \} from "\.\.\/\.\.\/src\/components\/markdown-viewer";/);
  assert.match(source, /const descriptionLooksLikeMarkdown = looksLikeMarkdown\(displayDescription\);/);
  assert.match(source, /descriptionLooksLikeMarkdown \?/);
  assert.match(source, /<MarkdownViewer[\s\S]*text=\{displayDescription\}/);
  assert.match(source, /<Text[\s\S]*\{displayDescription\}[\s\S]*<\/Text>/);
});

test("mobile comments use the same markdown guess before rendering text", () => {
  const source = readMobileSource("src/components/comments-list.tsx");

  assert.match(source, /import \{ looksLikeMarkdown \} from "@liaoran\/shared\/agent\/markdown";/);
  assert.match(source, /import \{ MarkdownViewer \} from "\.\/markdown-viewer";/);
  assert.match(source, /looksLikeMarkdown\(c\.text\) \?/);
  assert.match(source, /<MarkdownViewer[\s\S]*text=\{c\.text\}/);
  assert.match(source, /<Text[\s\S]*\{c\.text\}[\s\S]*<\/Text>/);
});
