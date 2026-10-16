import assert from "node:assert/strict";
import { test } from "node:test";
import {
  installTerminalHistory,
  readTerminalHistory,
  terminalHistoryFrame,
} from "../../src/agent/terminal-history.ts";

function fixture(count) {
  const messages = Array.from({ length: count }, (_, index) => ({
    id: String(index),
    role: "assistant",
    parts: [{ type: "text", text: `Message ${index}` }],
  }));
  const reads = [];
  return {
    messages,
    reads,
    session: {
      getHistoryRowStats: async () => messages.map(({ id, role }) => ({ id, role, bytes: 100 })),
      getMessage: async (id) => {
        reads.push(id);
        return messages.find((message) => message.id === id) ?? null;
      },
    },
  };
}

test("history pagination fetches only each requested page's message bodies", async () => {
  const { session, messages, reads } = fixture(130);
  const latest = await readTerminalHistory(session, messages);
  assert.equal(latest.source, "storage");
  assert.deepEqual(reads, messages.slice(80).map(({ id }) => id));
  const earlier = await readTerminalHistory(session, messages, latest.nextCursor);
  assert.deepEqual(earlier.messages.map(({ id }) => id), messages.slice(30, 80).map(({ id }) => id));
  const oldest = await readTerminalHistory(session, messages, earlier.nextCursor);
  assert.deepEqual(oldest.messages, messages.slice(0, 30));
  assert.equal(oldest.nextCursor, null);
  assert.equal(new Set(reads).size, 130);
});

test("removed or foreign branch cursors reset to recent history", async () => {
  const { session, messages } = fixture(80);
  const page = await readTerminalHistory(session, messages, "other-branch");
  assert.equal(page.reset, true);
  assert.equal(page.messages[0].id, "30");
  assert.equal(page.nextCursor, "30");
  assert.deepEqual((await readTerminalHistory(session, messages, "0")).messages, []);
  const empty = fixture(0);
  assert.deepEqual((await readTerminalHistory(empty.session, [])).messages, []);
});

test("HTTP and WebSocket connection snapshots are bounded without replacing runtime history", async () => {
  const { messages } = fixture(130);
  const sent = [];
  const streamFrame = JSON.stringify({ type: "cf_agent_stream_resuming", id: "stream" });
  const host = {
    messages,
    onRequest: async () => new Response("other route"),
    onConnect: async (connection) => {
      connection.send(JSON.stringify({ type: "cf_agent_chat_messages", messages }));
      connection.send(streamFrame);
    },
  };
  installTerminalHistory(host);
  const response = await host.onRequest(new Request("https://liaoran.com/agents/liaoran-task-agent/run/get-messages"));
  assert.equal((await response.json()).length, 50);
  assert.equal(await (await host.onRequest(new Request("https://liaoran.com/other"))).text(), "other route");
  await host.onConnect({ send: (data) => sent.push(data) }, {});
  const snapshot = JSON.parse(sent[0]);
  assert.equal(snapshot.history.source, "snapshot");
  assert.equal(snapshot.messages.length, 50);
  assert.equal(snapshot.history.nextCursor, "80");
  assert.equal(sent[1], streamFrame);
  assert.equal(host.messages, messages);
  assert.equal(host.messages.length, 130);
  assert.equal(terminalHistoryFrame(sent[0]), sent[0]);
});

test("stream, recovery, approval, and binary frames pass through unchanged", () => {
  for (const type of ["cf_agent_use_chat_response", "cf_agent_chat_recovering", "cf_agent_tool_approval", "cf_agent_stream_resume_none"]) {
    const frame = JSON.stringify({ type, body: "delta", done: false });
    assert.equal(terminalHistoryFrame(frame), frame);
  }
  const bytes = new Uint8Array([1, 2, 3]);
  assert.equal(terminalHistoryFrame(bytes), bytes);
  assert.equal(terminalHistoryFrame('invalid "cf_agent_chat_messages"'), 'invalid "cf_agent_chat_messages"');
});

test("a WebSocket snapshot is newer than a history request that is still reading storage", async () => {
  const { session, messages } = fixture(80);
  const pending = readTerminalHistory(session, messages);
  const snapshot = JSON.parse(terminalHistoryFrame(JSON.stringify({ type: "cf_agent_chat_messages", messages }), messages));
  const page = await pending;
  assert.ok(snapshot.history.version > page.version);
});

test("a long transcript produces a small recent-activity frame", () => {
  const { messages } = fixture(1000);
  for (const message of messages) message.parts[0].text = "Activity ".repeat(200);
  const transcript = JSON.stringify({ type: "cf_agent_chat_messages", messages });
  const projected = terminalHistoryFrame(transcript, messages);
  assert.equal(JSON.parse(projected).messages.length, 50);
  assert.ok(Buffer.byteLength(projected) < Buffer.byteLength(transcript) / 10);
  assert.equal(messages.length, 1000);
});
