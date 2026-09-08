import assert from "node:assert/strict";
import { test } from "node:test";
import type { Transaction } from "@liaoran/sync/core";
import {
  toAtomicModelMutations,
  toSyncModelRow,
  toSyncMutationRequest,
} from "./protocol.ts";
import { projectRow, PROJECT_1 } from "../../local-db/sync-test-helpers.ts";

function updateTransaction(payload: Transaction["payload"]): Transaction {
  return {
    clientTxId: "transaction",
    clientId: "client",
    modelName: "projects",
    modelId: PROJECT_1,
    action: "U",
    payload,
    state: "queued",
  };
}

test("ordered updates of one key preserve A to B to A within one atomic action", () => {
  const row = projectRow(PROJECT_1, "A");
  const mutations = toAtomicModelMutations(
    [
      { op: "put", entity: "projects", row: { ...row, name: "B" } },
      { op: "put", entity: "projects", row },
    ],
    () => toSyncModelRow("projects", row),
  );
  assert.deepEqual(
    mutations.map(({ action, payload }) => ({ action, payload })),
    [
      { action: "U", payload: { name: "B" } },
      { action: "U", payload: { name: "A" } },
    ],
  );
});

test("a create followed by a put of the same key becomes insert plus compact update", () => {
  const row = projectRow(PROJECT_1, "A");
  const mutations = toAtomicModelMutations(
    [
      { op: "put", entity: "projects", row },
      { op: "put", entity: "projects", row: { ...row, name: "B" } },
    ],
    () => null,
  );
  assert.deepEqual(
    mutations.map(({ action }) => action),
    ["I", "U"],
  );
  assert.deepEqual(mutations[1]?.payload, { name: "B" });
});

test("delete then recreate observes the deletion and repeated identical puts stay no-ops", () => {
  const row = projectRow(PROJECT_1, "A");
  const mutations = toAtomicModelMutations(
    [
      { op: "delete", entity: "projects", key: [PROJECT_1] },
      { op: "put", entity: "projects", row },
      { op: "put", entity: "projects", row },
    ],
    () => toSyncModelRow("projects", row),
  );
  assert.deepEqual(
    mutations.map(({ action }) => action),
    ["D", "I"],
  );
});

test("mutation limits measure the complete wire body and accept the exact byte boundary", () => {
  const tx = updateTransaction({ description: "" });
  const batch = { batchId: "batch", transactions: [tx] };
  const empty = toSyncMutationRequest(batch);
  assert.deepEqual(Object.keys(empty.transactions[0]!), [
    "clientTxId",
    "clientId",
    "modelName",
    "modelId",
    "action",
    "payload",
  ]);
  assert.equal(empty.transactions[0]!.action, "UPDATE");
  const overhead = new TextEncoder().encode(JSON.stringify(empty)).byteLength;
  tx.payload.description = "x".repeat(1_000_000 - overhead);
  assert.equal(
    new TextEncoder().encode(JSON.stringify(toSyncMutationRequest(batch)))
      .byteLength,
    1_000_000,
  );
  tx.payload.description += "x";
  assert.throws(() => toSyncMutationRequest(batch), {
    message: /1000000-byte request limit/,
    code: "INVALID_MUTATION_BATCH",
  });
});

test("mutation byte limits include UTF-8 expansion and JSON escaping", () => {
  for (const description of ["📁".repeat(250_000), '"'.repeat(500_000)]) {
    const tx = updateTransaction({ description });
    assert.ok(description.length < 1_000_000);
    assert.throws(
      () => toSyncMutationRequest({ batchId: "batch", transactions: [tx] }),
      /1000000-byte request limit/,
    );
  }
});

test("mutation count limits reject an empty or oversized atomic batch", () => {
  const tx = updateTransaction({ name: "Edit" });
  for (const transactions of [[], Array.from({ length: 10_001 }, () => tx)])
    assert.throws(
      () => toSyncMutationRequest({ batchId: "batch", transactions }),
      /between 1 and 10000 transactions/,
    );
});

test("mutation encoding rejects unsupported actions before accepting the batch", () => {
  const tx = updateTransaction({ name: "Edit" });
  for (const action of ["A", "V", "C", "G", "S", "INSERT", ""]) {
    assert.throws(
      () =>
        toSyncMutationRequest({
          batchId: "batch",
          transactions: [{ ...tx, action: action as Transaction["action"] }],
        }),
      { code: "INVALID_MUTATION_BATCH" },
    );
  }
});
