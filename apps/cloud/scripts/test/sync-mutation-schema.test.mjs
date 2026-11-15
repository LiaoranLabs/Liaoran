import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const output = ts.transpileModule(readFileSync(new URL("../../src/sync/mutate.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const module = { exports: {} };
new Function("exports", "module", "require", output)(module.exports, module, (name) => name === "zod" ? require(name) : {});
const { SyncMutationRequestSchema } = module.exports;

const transaction = {
  clientId: "client",
  clientTxId: "transaction",
  modelName: "tasks",
  modelId: "task",
  action: "UPDATE",
  payload: { title: "Task", priority: 1, completedAt: null },
};

test("oversized invalid sync batches produce one length issue without per-item amplification", () => {
  const input = { batchId: "batch", transactions: Array(10_001).fill(null) };
  assert.ok(Buffer.byteLength(JSON.stringify(input)) < 1_000_000);
  const result = SyncMutationRequestSchema.safeParse(input);
  assert.equal(result.success, false);
  assert.equal(result.error.issues.length, 1);
  assert.equal(result.error.issues[0].code, "too_big");
  assert.deepEqual(result.error.issues[0].path, ["transactions"]);
  assert.equal(result.error.issues[0].maximum, 10_000);
});

test("oversized sync batches reject before inspecting transaction fields", () => {
  let reads = 0;
  const item = new Proxy({}, { get() { reads++; throw new Error("Transaction fields must not be inspected"); } });
  const result = SyncMutationRequestSchema.safeParse({ batchId: "batch", transactions: Array(10_001).fill(item) });
  assert.equal(result.success, false);
  assert.equal(result.error.issues.length, 1);
  assert.equal(result.error.issues[0].code, "too_big");
  assert.equal(reads, 0);
});

test("bounded sync batches retain item validation, strict fields and inclusive length limits", () => {
  assert.deepEqual(SyncMutationRequestSchema.parse({ batchId: "batch", transactions: [transaction] }), { batchId: "batch", transactions: [transaction] });
  const maximum = Array.from({ length: 10_000 }, (_, index) => ({ ...transaction, clientTxId: `transaction-${index}` }));
  assert.equal(SyncMutationRequestSchema.parse({ batchId: "batch", transactions: maximum }).transactions.length, 10_000);
  const empty = SyncMutationRequestSchema.safeParse({ batchId: "batch", transactions: [] });
  assert.equal(empty.success, false);
  assert.equal(empty.error.issues[0].code, "too_small");
  const malformed = SyncMutationRequestSchema.safeParse({ batchId: "batch", transactions: [null] });
  assert.equal(malformed.success, false);
  assert.deepEqual(malformed.error.issues[0].path, ["transactions", 0]);
  assert.equal(SyncMutationRequestSchema.safeParse({ batchId: "batch", transactions: [{ ...transaction, unexpected: true }] }).success, false);
  assert.equal(SyncMutationRequestSchema.safeParse({ batchId: "batch", transactions: [transaction], unexpected: true }).success, false);
});
