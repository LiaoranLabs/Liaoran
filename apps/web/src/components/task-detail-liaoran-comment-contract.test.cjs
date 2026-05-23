const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const webRoot = resolve(__dirname, "../..");

function taskDetailSource() {
  return readFileSync(
    resolve(webRoot, "src/components/task-detail-dialog.tsx"),
    "utf8",
  );
}

test("task detail keeps Liaoran available for completed tasks", () => {
  const source = taskDetailSource();
  const headerStart = source.indexOf("className={`border-b px-6 py-4 pr-14");
  const taskStateStart = source.indexOf("<TaskStateRow");
  const header = source.slice(headerStart, taskStateStart);

  assert.match(header, /<TaskAgentRunBadge task=\{task\} \/>/);
  assert.doesNotMatch(header, /isTerminalStatus\(task\.status\)/);
});

test("new human comments on unassigned tasks wake Liaoran and pass the comment id", () => {
  const source = taskDetailSource();
  const start = source.indexOf("function TaskCommentsThread");
  const end = source.indexOf("function TaskLiaoranBanner", start);
  const body = source.slice(start, end);

  assert.match(body, /const liaoran = findLiaoranAgent\(agents\)/);
  assert.match(body, /const commentAgent = assignedAgent \?\? liaoran/);
  assert.match(body, /const commentAgentIsLiaoran = commentAgent[\s\S]*isLiaoranAgent\(commentAgent\)[\s\S]*: false/);
  assert.match(body, /ask\.mutate\(/);
  assert.match(body, /triggerCommentId: comment\.id/);
  assert.match(body, /runAgent\.mutate\(/);
  assert.match(body, /name: commentAgent!\.name/);
});
