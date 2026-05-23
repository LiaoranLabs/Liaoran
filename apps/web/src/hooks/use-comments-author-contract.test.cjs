const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const webRoot = resolve(__dirname, "../..");

test("new comment optimistic rows include the current user author", () => {
  const source = readFileSync(
    resolve(webRoot, "src/hooks/use-comments.ts"),
    "utf8",
  );

  assert.match(source, /type OptimisticCommentAuthor/);
  assert.match(source, /author: input\.author/);
  assert.match(source, /name: me\.name\.trim\(\)/);
  assert.match(source, /avatarUrl: me\.avatarUrl \?\? me\.image \?\? null/);
  assert.doesNotMatch(source, /author:\s*null/);
});
