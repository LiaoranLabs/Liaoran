const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");
const source = readFileSync(resolve(mobileRoot, "src/lib/use-ws.ts"), "utf8");

test("mobile websocket invalidates notifications on notification events", () => {
  assert.match(source, /msg\.type\.startsWith\("notification\."\)/);
  assert.match(source, /queryKey:\s*\["notifications"\]/);
});

test("only head-bearing sync.changed events trigger entity reconciliation", () => {
  assert.match(
    source,
    /msg\.type === "sync\.changed"[\s\S]*?reconcile\(\{\s*remoteHead: msg\.head,\s*generation: msg\.generation,\s*\}\)/,
  );
  assert.doesNotMatch(source, /SYNC_EVENT_PREFIXES|shouldPullSync/);
  assert.doesNotMatch(source, /offlineRuntime\.reconcile\(\);/);
});

test("mobile websocket cleanup detaches close handler before closing", () => {
  const detachOpenIndex = source.indexOf("ws.onopen = null");
  const detachMessageIndex = source.indexOf("ws.onmessage = null");
  const detachIndex = source.indexOf("ws.onclose = null");
  const closeIndex = source.indexOf("ws.close()");

  assert.notEqual(detachOpenIndex, -1);
  assert.notEqual(detachMessageIndex, -1);
  assert.notEqual(detachIndex, -1);
  assert.notEqual(closeIndex, -1);
  assert.ok(detachOpenIndex < closeIndex);
  assert.ok(detachMessageIndex < closeIndex);
  assert.ok(detachIndex < closeIndex);
});

test("mobile websocket does not open a duplicate while connecting", () => {
  assert.match(source, /WebSocket\.CONNECTING/);
});

test("mobile websocket does not reconnect after every subscriber unmounts", () => {
  assert.match(source, /let wsSubscriberCount = 0/);
  assert.match(source, /function scheduleReconnect/);
  assert.match(
    source,
    /wsSubscriberCount <= 0 \|\| requestGateSnapshot\.paused/,
  );
  assert.match(source, /requestGateSnapshot\.epoch !== epoch/);
  assert.match(
    source,
    /wsSubscriberCount === 0[\s\S]*?clearReconnectTimer\(\);[\s\S]*?closeSocket\(\);/,
  );
});
