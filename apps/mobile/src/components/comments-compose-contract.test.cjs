const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function readMobileSource(relativePath) {
  return readFileSync(resolve(mobileRoot, relativePath), "utf8");
}

test("mobile comments expose a user compose path", () => {
  const source = readMobileSource("src/components/comments-list.tsx");

  assert.match(source, /import \{ useComments, useCreateComment \} from "\.\.\/lib\/use-comments";/);
  assert.match(source, /TextInput/);
  assert.match(source, /const \[draft, setDraft\] = useState\(""\);/);
  assert.match(source, /function submitComment\(\)/);
  assert.match(source, /create\.mutate\(\s*\{ taskId, text: trimmed \}/);
  assert.match(source, /setDraft\(""\)/);
  assert.doesNotMatch(source, /Compose lands in a later phase/);
});

test("mobile comment submit can wake the assigned agent with triggerCommentId", () => {
  const source = readMobileSource("src/components/comments-list.tsx");
  const detailSource = readMobileSource("app/tasks/[id].tsx");
  const autoLiaoranSource = readMobileSource("src/lib/use-auto-liaoran.ts");

  assert.match(detailSource, /<CommentsList task=\{task\} \/>/);
  assert.match(source, /useTaskDetailLiaoran\(\)/);
  assert.match(source, /useRunAgent\(\)/);
  assert.match(source, /triggerCommentId: comment\.id/);
  assert.match(source, /commentAgentBound/);
  assert.match(autoLiaoranSource, /triggerCommentId\?: string/);
  assert.match(autoLiaoranSource, /\.\.\.\(triggerCommentId \? \{ triggerCommentId \} : \{\}\)/);
});

test("mobile comment creation uses optimistic TanStack DB insert", () => {
  const source = readMobileSource("src/lib/use-comments.ts");

  assert.match(source, /commentsCollection\.insert\(/);
  assert.match(source, /await tx\.isPersisted\.promise/);
  assert.match(source, /randomUUID\(\)/);
  assert.match(source, /queryFn: \(\) => api\.get<CurrentUser>\("\/users\/me"\)/);
  assert.match(source, /author: OptimisticCommentAuthor/);
});
