const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");

const mobileRoot = resolve(__dirname, "../..");

test("mobile websocket invalidates notifications on notification events", () => {
  const source = readFileSync(resolve(mobileRoot, "src/lib/use-ws.ts"), "utf8");

  assert.match(source, /msg\.type\.startsWith\("notification\."\)/);
  assert.match(source, /queryKey:\s*\["notifications"\]/);
});

test("mobile websocket cleanup detaches close handler before closing", () => {
  const source = readFileSync(resolve(mobileRoot, "src/lib/use-ws.ts"), "utf8");
  const detachIndex = source.indexOf("ws.onclose = null");
  const closeIndex = source.indexOf("ws.close()");

  assert.notEqual(detachIndex, -1);
  assert.notEqual(closeIndex, -1);
  assert.ok(detachIndex < closeIndex);
});

test("mobile websocket does not open a duplicate while connecting", () => {
  const source = readFileSync(resolve(mobileRoot, "src/lib/use-ws.ts"), "utf8");

  assert.match(source, /WebSocket\.CONNECTING/);
});
