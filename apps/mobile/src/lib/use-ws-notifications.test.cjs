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
