import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareSyncId,
  finalizeBootstrapMetadata,
  generateUUID,
  parseBootstrapLine,
  parseDeltaPacket,
  parseSyncId,
  readNdjsonLines,
} from "./index.ts";

test("sync cursors compare without precision loss and reject ambiguous encodings", () => {
  assert.equal(compareSyncId("9007199254740993", "9007199254740992"), 1);
  assert.equal(compareSyncId("100", "99"), 1);
  assert.equal(compareSyncId("99", "100"), -1);
  assert.equal(compareSyncId("21", "22"), -1);
  assert.equal(compareSyncId("0", "0"), 0);
  for (const input of [
    1,
    null,
    undefined,
    "",
    "01",
    "00",
    "-1",
    "+1",
    "1.1",
    " 1",
    "1e3",
  ])
    assert.throws(() => parseSyncId(input), /Invalid/);
});

test("bootstrap decoding keeps typed cursor/generation and validates full snapshot fences", () => {
  assert.equal(parseBootstrapLine("  "), null);
  assert.deepEqual(
    parseBootstrapLine('{"__class":"Task","id":"a","title":"Hi"}'),
    {
      type: "row",
      row: { modelName: "Task", data: { id: "a", title: "Hi" } },
    },
  );
  const raw = {
    lastSyncId: "9",
    generation: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    schemaHash: "10",
    subscribedSyncGroups: ["tenant"],
  };
  const parsed = parseBootstrapLine(JSON.stringify({ _metadata_: raw }));
  assert.equal(parsed?.type, "meta");
  if (parsed?.type !== "meta") throw new Error("Missing metadata");
  assert.deepEqual(finalizeBootstrapMetadata(parsed.metadata), {
    lastSyncId: "9",
    generation: raw.generation,
  });
  for (const metadata of [null, {}])
    assert.throws(
      () => finalizeBootstrapMetadata(metadata),
      /missing metadata/,
    );
  assert.throws(
    () => finalizeBootstrapMetadata({ lastSyncId: "01" }),
    /Invalid/,
  );
  for (const invalid of [
    {},
    { lastSyncId: 9 },
    { ...raw, generation: 123 },
    { ...raw, generation: null },
    { ...raw, generation: {} },
    { ...raw, subscribedSyncGroups: "tenant" },
    { ...raw, subscribedSyncGroups: [123] },
  ])
    assert.throws(
      () => parseBootstrapLine(JSON.stringify({ _metadata_: invalid })),
      /Invalid/,
    );
  for (const rowCount of [
    undefined,
    null,
    -1,
    0.5,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    assert.throws(
      () => parseBootstrapLine(JSON.stringify({ type: "end", rowCount })),
      /row count/,
    );
  assert.throws(() => parseBootstrapLine('{"id":"a"}'), /model name/);
  assert.throws(
    () => parseBootstrapLine('{"type":"error","error":"stream failed"}'),
    /stream failed/,
  );
  assert.throws(() => parseBootstrapLine("[]"), /Invalid bootstrap record/);
  assert.deepEqual(parseBootstrapLine('{"type":"end","rowCount":2}'), {
    type: "end",
    rowCount: 2,
  });
});

test("delta parser reads current server actions and preserves precise cursors", () => {
  const action = {
    syncId: "9007199254740993",
    modelName: "Task",
    modelId: "a",
    action: "I",
    data: { id: "a" },
    groupId: "tenant",
    clientId: "client",
    clientTxId: "transaction",
    createdAt: "2026-09-08T00:00:00.000Z",
  };
  for (const code of ["I", "U", "D"] as const) {
    const { syncId, createdAt, ...fields } = action;
    assert.deepEqual(
      parseDeltaPacket({
        actions: [{ ...action, action: code }],
        lastSyncId: syncId,
        hasMore: false,
      }),
      {
        actions: [
          {
            ...fields,
            id: syncId,
            action: code,
            createdAt: new Date(createdAt),
          },
        ],
        lastSyncId: syncId,
        hasMore: false,
      },
    );
  }
  assert.deepEqual(
    parseDeltaPacket({ actions: [], lastSyncId: "0", hasMore: false }),
    { actions: [], lastSyncId: "0", hasMore: false },
  );
});

test("delta parser rejects legacy envelopes, aliases and unsupported action codes", () => {
  const action = {
    syncId: "3",
    modelName: "Task",
    modelId: "a",
    action: "I",
    data: { id: "a" },
  };
  const packet = { actions: [action], lastSyncId: "3", hasMore: false };
  for (const legacy of [null, [], [action], action, { type: "delta", packet }])
    assert.throws(() => parseDeltaPacket(legacy), /Invalid delta packet/);
  for (const legacy of [
    { ...action, id: "3", syncId: undefined },
    { ...action, model: "Task", modelName: undefined },
    ...["A", "V", "C", "G", "S", "EXECUTE"].map((code) => ({
      ...action,
      action: code,
    })),
  ])
    assert.throws(
      () => parseDeltaPacket({ ...packet, actions: [legacy] }),
      /Invalid/,
    );
});

test("delta parser validates action shapes, timestamps and continuation markers", () => {
  const action = {
    syncId: "3",
    modelName: "Task",
    modelId: "a",
    action: "I",
    data: { id: "a" },
  };
  const packet = { actions: [action], lastSyncId: "3", hasMore: false };
  assert.throws(() => parseDeltaPacket({ actions: [null], hasMore: "yes" }), {
    message: "Invalid sync action",
  });
  for (const bad of [
    null,
    { ...action, data: [] },
    { ...action, data: null },
    { ...action, syncId: 3 },
    { ...action, modelName: "" },
    { ...action, modelId: "" },
    { ...action, createdAt: "not a date" },
  ])
    assert.throws(
      () => parseDeltaPacket({ ...packet, actions: [bad] }),
      /Invalid/,
    );
  for (const lastSyncId of [undefined, null, 3, "01", "-1"])
    assert.throws(() => parseDeltaPacket({ ...packet, lastSyncId }), /Invalid/);
  for (const hasMore of [undefined, null, 1, "yes"])
    assert.throws(
      () => parseDeltaPacket({ ...packet, hasMore }),
      /continuation/,
    );
});

test("NDJSON decodes split UTF-8 and a final record without a newline", async () => {
  const bytes = new TextEncoder().encode('  {"name":"📁"}\r\n\n{"last":true}');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const result: string[] = [];
  for await (const line of readNdjsonLines(stream)) result.push(line);
  assert.deepEqual(result, ['{"name":"📁"}', '{"last":true}']);
  assert.equal(stream.locked, false);
});

test("NDJSON bounds unterminated lines and cancels the response on failure", async () => {
  let cancelled = false;
  let chunksRead = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksRead++;
      controller.enqueue(new TextEncoder().encode("x".repeat(32)));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(async () => {
    for await (const _line of readNdjsonLines(stream, undefined, 64)) {
      assert.fail("An unterminated oversized line must never be published");
    }
  }, /exceeds the transport limit/);
  assert.equal(cancelled, true);
  assert.equal(stream.locked, false);
  assert.ok(chunksRead <= 4);
});

test("NDJSON cancels on consumer exit and read timeout", async () => {
  let exited = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("first\nsecond\n"));
    },
    cancel() {
      exited = true;
    },
  });
  for await (const line of readNdjsonLines(stream)) {
    assert.equal(line, "first");
    break;
  }
  assert.equal(exited, true);
  assert.equal(stream.locked, false);
  let timedOut = false;
  const stalled = new ReadableStream<Uint8Array>({
    cancel() {
      timedOut = true;
    },
  });
  await assert.rejects(async () => {
    for await (const _line of readNdjsonLines(stalled, 10)) {
      /* no chunks */
    }
  }, /Stream read timed out after 10ms/);
  assert.equal(timedOut, true);
  assert.equal(stalled.locked, false);
});

function withCrypto(cryptoApi: unknown, run: () => void): void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: cryptoApi,
  });
  try {
    run();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
    else Reflect.deleteProperty(globalThis, "crypto");
  }
}

test("UUID generation uses the available secure randomUUID implementation", (t) => {
  const randomUUID = t.mock.method(globalThis.crypto, "randomUUID");
  const first = generateUUID();
  const second = generateUUID();
  const uuidV4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert.match(first, uuidV4);
  assert.match(second, uuidV4);
  assert.notEqual(first, second);
  assert.equal(randomUUID.mock.callCount(), 2);
});

test("UUID generation falls back to secure random bytes with v4 version and variant bits", () => {
  let calls = 0;
  withCrypto(
    {
      getRandomValues(bytes: Uint8Array) {
        calls++;
        assert.equal(bytes.length, 16);
        return bytes.fill(255);
      },
    },
    () => {
      assert.equal(generateUUID(), "ffffffff-ffff-4fff-bfff-ffffffffffff");
    },
  );
  assert.equal(calls, 1);
});

test("UUID generation fails without a secure random source", () => {
  for (const cryptoApi of [undefined, {}]) {
    withCrypto(cryptoApi, () => {
      assert.throws(() => generateUUID(), {
        message:
          "Secure random generation is required for sync transaction IDs",
      });
    });
  }
});
