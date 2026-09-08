import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compareSyncId,
  computeSchemaHash,
  createDeleteTransaction,
  createInsertTransaction,
  createTransactionBatch,
  createUndoTransaction,
  createUpdateTransaction,
  finalizeBootstrapMetadata,
  ModelRegistry,
  parseBootstrapLine,
  parseDeltaPacket,
  parseSyncId,
  readNdjsonLines,
  type SchemaDefinition,
} from "./index.ts";

test("schema hashes preserve persisted IDs and do not reorder callers' definitions", () => {
  const schema: SchemaDefinition = {
    models: {
      Task: {
        loadStrategy: "instant",
        fields: { title: {}, id: {}, note: {} },
        indexes: [{ fields: ["title", "id"] }, { fields: ["id"] }],
      },
      Project: { loadStrategy: "instant", fields: { title: {}, id: {} } },
    },
  };
  const before = JSON.stringify(schema);
  const registry = new ModelRegistry(schema);
  assert.equal(computeSchemaHash(schema), "40eeafd63f42903c");
  assert.equal(computeSchemaHash({ models: {} }), "fb3410099f25c7a1");
  assert.equal(registry.getSchemaHash(), "40eeafd63f42903c");
  assert.equal(JSON.stringify(schema), before);
  assert.deepEqual(registry.getPropertyNames("Task"), ["id", "note", "title"]);
  const snapshot = registry.snapshot();
  snapshot.models.Task!.meta.loadStrategy = "local";
  snapshot.models.Task!.meta.indexes![0]!.fields.push("changed");
  assert.equal(registry.getModelMetadata("Task")!.loadStrategy, "instant");
  assert.deepEqual(registry.getModelMetadata("Task")!.indexes![0]!.fields, [
    "title",
    "id",
  ]);
  assert.equal(JSON.stringify(schema), before);
  schema.models.Task!.indexes![0]!.fields.push("later change");
  assert.deepEqual(registry.getModelMetadata("Task")!.indexes![0]!.fields, [
    "title",
    "id",
  ]);
});

test("model lookup never exposes inherited object properties", () => {
  const registry = new ModelRegistry({
    models: { Task: { fields: { id: {} } } },
  });
  for (const name of ["__proto__", "constructor", "toString"]) {
    assert.equal(registry.hasModel(name), false);
    assert.equal(registry.getModelMetadata(name), undefined);
    assert.equal(registry.getModel(name), undefined);
    assert.deepEqual(registry.getPropertyNames(name), []);
    assert.equal(registry.getModelProperties(name).size, 0);
  }
  const explicit = new ModelRegistry(
    JSON.parse('{"models":{"__proto__":{"fields":{"constructor":{}}}}}'),
  );
  assert.equal(explicit.hasModel("__proto__"), true);
  assert.deepEqual(explicit.getPropertyNames("__proto__"), [
    "constructor",
    "id",
  ]);
});

test("relation metadata preserves aliases, kind precedence and custom types", () => {
  const registry = new ModelRegistry({
    models: {
      Task: {
        primaryKey: "key",
        relations: {
          parent: { model: "Task", kind: "belongsTo", type: "hasMany" },
          children: { model: "Task", type: "hasMany" },
          labels: { model: "Label", kind: "manyToMany" },
          owner: { model: "User" },
          custom: { model: "Task", kind: "customReference" },
          constructor: { model: "Task", kind: "constructor" },
        },
      },
    },
  });
  assert.equal(registry.getPrimaryKey("Task"), "key");
  assert.deepEqual(Object.fromEntries(registry.getModelProperties("Task")), {
    key: { type: "property" },
    parent: { type: "reference", referenceModel: "Task" },
    children: { type: "referenceCollection", referenceModel: "Task" },
    labels: { type: "referenceArray", referenceModel: "Label" },
    owner: { type: "reference", referenceModel: "User" },
    custom: { type: "customReference", referenceModel: "Task" },
    constructor: { type: "constructor", referenceModel: "Task" },
  });
});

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

test("bootstrap decoding preserves tenant metadata and validates full snapshot fences", () => {
  assert.equal(parseBootstrapLine("  "), null);
  assert.deepEqual(
    parseBootstrapLine('{"__class":"Task","id":"a","title":"Hi"}'),
    {
      type: "row",
      row: { modelName: "Task", data: { id: "a", title: "Hi" } },
    },
  );
  const parsed = parseBootstrapLine(
    '{"_metadata_":{"lastSyncId":"9","generation":"g","subscribedSyncGroups":["tenant"]}}',
  );
  assert.equal(parsed?.type, "meta");
  if (parsed?.type !== "meta") throw new Error("Missing metadata");
  assert.equal(
    finalizeBootstrapMetadata(parsed.metadata, { type: "full" }).raw!
      .generation,
    "g",
  );
  assert.throws(
    () => finalizeBootstrapMetadata(null, { type: "full" }),
    /missing metadata/,
  );
  assert.throws(
    () => parseBootstrapLine('{"_metadata_":{"lastSyncId":9}}'),
    /Invalid/,
  );
  assert.throws(
    () => parseBootstrapLine('{"type":"end","rowCount":-1}'),
    /row count/,
  );
  assert.throws(() => parseBootstrapLine('{"id":"a"}'), /model name/);
  assert.deepEqual(parseBootstrapLine('{"type":"end","rowCount":2}'), {
    type: "end",
    rowCount: 2,
  });
});

test("delta parser validates individual actions and cursor types", () => {
  const action = {
    id: "3",
    modelName: "Task",
    modelId: "a",
    action: "I",
    data: { id: "a" },
  };
  assert.deepEqual(
    parseDeltaPacket({
      actions: [action],
      lastSyncId: "3",
      hasMore: false,
    }),
    {
      actions: [action],
      lastSyncId: "3",
      hasMore: false,
    },
  );
  assert.deepEqual(
    parseDeltaPacket({
      type: "delta",
      packet: { actions: [action], lastSyncId: "3" },
    }),
    { actions: [action], lastSyncId: "3" },
  );
  assert.deepEqual(parseDeltaPacket([action]), {
    actions: [action],
    lastSyncId: "3",
  });
  assert.deepEqual(parseDeltaPacket(action), {
    actions: [action],
    lastSyncId: "3",
  });
  assert.deepEqual(parseDeltaPacket([]), { actions: [], lastSyncId: "0" });
  assert.throws(() => parseDeltaPacket([null]), {
    message: "Invalid sync action",
  });
  assert.throws(() => parseDeltaPacket({ actions: [null], hasMore: "yes" }), {
    message: "Invalid sync action",
  });
  for (const bad of [
    { actions: [null], lastSyncId: "3" },
    { actions: [{ ...action, data: [] }], lastSyncId: "3" },
    { actions: [{ ...action, id: 3 }], lastSyncId: "3" },
    { actions: [{ ...action, action: "EXECUTE" }], lastSyncId: "3" },
    { actions: [action], lastSyncId: 3 },
    { actions: [action], lastSyncId: "3", hasMore: "yes" },
  ])
    assert.throws(() => parseDeltaPacket(bad), /Invalid/);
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

test("transaction identities and undo payloads preserve durable mutation shapes", () => {
  const original = { title: "before", note: undefined };
  const update = createUpdateTransaction(
    "c",
    "Task",
    "a",
    { title: "after", note: "new" },
    original,
  );
  assert.equal(update.state, "queued");
  assert.equal(update.retryCount, 0);
  assert.match(update.clientTxId, /^[0-9a-f-]{36}$/);
  const undo = createUndoTransaction(update)!;
  assert.deepEqual(undo.payload, { title: "before", note: null });
  assert.notEqual(undo.clientTxId, update.clientTxId);
  const insert = createInsertTransaction("c", "Task", "b", { id: "b" });
  assert.equal(createUndoTransaction(insert)!.action, "D");
  const remove = createDeleteTransaction("c", "Task", "b", {
    id: "b",
    title: "old",
  });
  assert.deepEqual(createUndoTransaction(remove)!.payload, {
    id: "b",
    title: "old",
  });
  assert.equal(createUndoTransaction({ ...remove, original: undefined }), null);
  assert.equal(createUndoTransaction({ ...update, original: undefined }), null);
  assert.equal(createUndoTransaction({ ...update, action: "A" }), null);
  assert.equal(
    createUndoTransaction(update, "other-client")!.clientId,
    "other-client",
  );
  const list = [insert, update];
  const batch = createTransactionBatch(list);
  list.pop();
  assert.equal(batch.transactions.length, 2);
  const data = { id: "c", details: { items: ["old"] } };
  const nested = createInsertTransaction("c", "Task", "c", data);
  data.details.items.push("new");
  assert.deepEqual(nested.payload.details, { items: ["old"] });
});
