import assert from "node:assert/strict";
import { test } from "node:test";
import type { UIMessage } from "ai";
import {
  AGENT_HISTORY_PAGE_BYTES,
  historyPageStart,
  mergeHistoryPage,
  mergeLiveHistory,
  prependHistoryPage,
  parseHistoryFrame,
  recentHistoryPage,
} from "./history.ts";
import { buildRunView } from "./run-view.ts";

const message = (id: number, text = `Message ${id}`): UIMessage => ({
  id: String(id),
  role: "assistant",
  parts: [{ type: "text", text }],
});

test("recent history contains only the last page without changing its source", () => {
  const messages = Array.from({ length: 130 }, (_, index) => message(index));
  const page = recentHistoryPage(messages);
  assert.equal(page.messages.length, 50);
  assert.equal(page.messages[0].id, "80");
  assert.equal(page.messages.at(-1)?.id, "129");
  assert.equal(page.nextCursor, "80");
  assert.equal(messages.length, 130);
  assert.equal(recentHistoryPage([]).nextCursor, null);
  assert.equal(recentHistoryPage(messages.slice(0, 50)).nextCursor, null);
});

test("history pages respect stored byte sizes and keep an oversized message intact", () => {
  const rows = [{ bytes: 50 }, { bytes: AGENT_HISTORY_PAGE_BYTES }, { bytes: 50 }];
  assert.equal(historyPageStart(rows, 3), 2);
  assert.equal(historyPageStart(rows, 2), 1);
  assert.equal(historyPageStart(rows, 0), 0);
  const large = message(2, "界".repeat(AGENT_HISTORY_PAGE_BYTES));
  const page = recentHistoryPage([message(1), large]);
  assert.deepEqual(page.messages, [large]);
  assert.equal(page.nextCursor, "2");
});

test("omitted messages still seed the plan and workspace binding", () => {
  const plan = [{ label: "Research", status: "in_progress" as const }];
  const binding = { projectId: "project", projectName: "Work" };
  const setup: UIMessage = {
    id: "setup",
    role: "assistant",
    parts: [
      { type: "dynamic-tool", toolName: "update_plan", toolCallId: "plan", state: "output-available", input: { plan }, output: "ok" },
      { type: "dynamic-tool", toolName: "set_workspace", toolCallId: "workspace", state: "output-available", input: {}, output: JSON.stringify({ ok: true, bound: { id: "project", name: "Work" } }) },
    ],
  };
  const page = recentHistoryPage([setup, ...Array.from({ length: 50 }, (_, index) => message(index))]);
  assert.deepEqual(page.context, { plan, workspaceBinding: binding });
  const view = buildRunView(page.messages, () => "2026-10-16T00:00:00Z", {
    agentName: "Liaoran",
    taskId: "task",
    initialPlan: page.context.plan,
    initialWorkspaceBinding: page.context.workspaceBinding!,
  });
  assert.deepEqual(view.plan, plan);
  assert.equal(view.parts.length, 50);
});

test("checkpoint metadata preserves context across an already windowed server cache", () => {
  const context = { plan: [{ label: "Keep going", status: "in_progress" as const }] };
  const first = { ...message(1), metadata: { terminalContext: context } };
  assert.deepEqual(recentHistoryPage([first, message(2)]).context, context);
});

test("recent snapshots retain loaded older pages and replace the current branch tail", () => {
  const current = recentHistoryPage([message(1), message(2), message(3)]);
  const next = { ...recentHistoryPage([message(2, "updated"), message(4)]), version: current.version + 1 };
  const merged = mergeHistoryPage(current, next);
  assert.deepEqual(merged.messages.map((item) => item.id), ["1", "2", "4"]);
  assert.equal(merged.messages[1].parts[0].type, "text");
  assert.equal(mergeHistoryPage(merged, current), merged);
  const differentBranch = { ...recentHistoryPage([message(8)]), version: next.version + 1 };
  assert.deepEqual(mergeHistoryPage(merged, differentBranch), differentBranch);
});

test("older pages deduplicate without replacing newer streamed results", () => {
  const current = recentHistoryPage([message(3, "new"), message(4)]);
  const earlier = recentHistoryPage([message(1), message(2), message(3, "old")]);
  const merged = prependHistoryPage(current, earlier);
  assert.deepEqual(merged.messages.map((item) => item.id), ["1", "2", "3", "4"]);
  assert.deepEqual(merged.messages[2], current.messages[0]);
  assert.equal(merged.version, current.version);
  assert.deepEqual(prependHistoryPage(current, { ...earlier, reset: true }), { ...earlier, reset: true });
});

test("a delayed history response fills gaps without overwriting a newer compacted snapshot", () => {
  const full = Array.from({ length: 80 }, (_, index) => message(index));
  const fetched = { ...recentHistoryPage(full), source: "storage" as const };
  const compacted = recentHistoryPage([message(-1, "Summary"), ...full.slice(-4)]);
  const merged = mergeHistoryPage(compacted, fetched);
  assert.deepEqual(merged.messages, full.slice(-50));
  assert.equal(merged.nextCursor, "30");
  assert.equal(merged.version, compacted.version);
  const nextSnapshot = recentHistoryPage([message(-1, "Summary"), ...full.slice(-4), message(80)]);
  assert.deepEqual(mergeHistoryPage(merged, nextSnapshot).messages.map((item) => item.id), [...full.slice(-50), message(80)].map((item) => item.id));
});

test("compacted snapshots preserve the storage pagination boundary in either arrival order", () => {
  const context = {
    plan: [{ label: "Research", status: "in_progress" as const }],
    workspaceBinding: { projectId: "project", projectName: "Work" },
  };
  const saved = [
    message(0, "x".repeat(AGENT_HISTORY_PAGE_BYTES)),
    { ...message(1), metadata: { terminalContext: context } },
    message(2),
  ];
  const storage = { ...recentHistoryPage(saved), source: "storage" as const };
  assert.deepEqual(storage.messages.map(({ id }) => id), ["1", "2"]);
  assert.equal(storage.nextCursor, "1");
  for (const version of [storage.version - 1, storage.version + 1]) {
    const snapshot = {
      ...recentHistoryPage([message(-1, "Summary"), ...storage.messages]),
      version,
    };
    assert.equal(snapshot.nextCursor, null);
    for (const [current, incoming] of [[storage, snapshot], [snapshot, storage]]) {
      const merged = mergeHistoryPage(current, incoming);
      assert.equal(merged.nextCursor, storage.nextCursor);
      assert.deepEqual(merged.context, context);
      assert.equal(merged.source, "storage");
      assert.deepEqual(merged.messages, storage.messages);
      assert.equal(merged.version, Math.max(storage.version, snapshot.version));
      const earlier = { ...recentHistoryPage(saved.slice(0, 1)), source: "storage" as const };
      const loaded = prependHistoryPage(merged, earlier);
      assert.deepEqual(loaded.messages, saved);
      assert.equal(loaded.nextCursor, null);
    }
  }
});

test("live output wins during streaming while completed snapshots remain authoritative", () => {
  const history = recentHistoryPage([message(1), message(2, "saved"), message(3)]);
  const live = [message(2, "streaming"), message(4, "new")];
  const streaming = mergeLiveHistory(history, live, true);
  assert.deepEqual(streaming.map((item) => item.id), ["1", "2", "3", "4"]);
  assert.deepEqual(streaming[1], live[0]);
  assert.deepEqual(mergeLiveHistory(history, live)[1], history.messages[1]);
  assert.deepEqual(mergeLiveHistory(undefined, live), live);
});

test("a fresh snapshot does not resurrect cached messages removed by a branch change or gap", () => {
  const history = recentHistoryPage([message(100), message(101)]);
  const old = message(1);
  const pending = message(102);
  const merged = mergeLiveHistory(history, [old, pending], true, new Set([old.id]));
  assert.deepEqual(merged.map((item) => item.id), ["100", "101", "102"]);
});

test("history metadata is read only from valid transcript snapshots", () => {
  const page = recentHistoryPage([message(1)]);
  const { messages, ...history } = page;
  assert.deepEqual(parseHistoryFrame(JSON.stringify({ type: "cf_agent_chat_messages", messages, history })), page);
  for (const data of [null, 'bad "cf_agent_chat_messages"', JSON.stringify({ type: "cf_agent_chat_messages", messages })]) {
    assert.equal(parseHistoryFrame(data), null);
  }
});
