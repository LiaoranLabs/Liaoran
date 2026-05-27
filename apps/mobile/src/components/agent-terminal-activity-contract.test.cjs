const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

function read(path) {
  return readFileSync(resolve(mobileRoot, path), "utf8");
}

test("mobile agent terminal consumes shared activity rows", () => {
  const route = read("app/agents/tasks/[agentTaskId]/terminal.tsx");
  const feed = read("src/components/agent-terminal-feed.tsx");

  assert.match(route, /buildActivityTimeline/);
  assert.match(route, /const activityEntries = useMemo/);
  assert.match(route, /<TimelineRow key=\{entry\.key\} entry=\{entry\} \/>/);
  assert.match(feed, /type AgentActivityItem/);
  assert.match(feed, /View details/);
  assert.match(feed, /Hide details/);
  assert.match(feed, /ActivityDetails/);
  assert.match(feed, /ToolCallDetail/);
});

test("mobile default activity rows avoid terminal prompt chrome", () => {
  const feed = read("src/components/agent-terminal-feed.tsx");

  assert.doesNotMatch(feed, /text-terminal-prompt[^\n]*>\$</);
  assert.doesNotMatch(
    feed,
    /className="text-terminal-command text-xs font-mono mt-0\.5"/,
  );
  assert.match(feed, /ActivityIcon/);
  assert.match(feed, /text-sm font-medium/);
});
