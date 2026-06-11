import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { appendWithCoalescing } from "./outbox.ts";
import type { OutboxOp } from "./types.ts";

let counter = 0;
function op(partial: Partial<OutboxOp>): OutboxOp {
  counter += 1;
  return {
    opId: `op-${counter}`,
    entity: "task",
    kind: "update",
    entityId: "t1",
    payload: undefined,
    enqueuedAt: counter,
    attempts: 0,
    ...partial,
  };
}

describe("outbox coalescing", () => {
  it("merges consecutive update deltas for the same entity", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ kind: "update", payload: { title: "a" } }));
    ops = appendWithCoalescing(ops, op({ kind: "update", payload: { status: "done" } }));
    assert.equal(ops.length, 1);
    assert.deepEqual(ops[0].payload, { title: "a", status: "done" });
  });

  it("keeps later fields when update deltas overlap", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ payload: { title: "first" } }));
    ops = appendWithCoalescing(ops, op({ payload: { title: "second" } }));
    assert.deepEqual(ops[0].payload, { title: "second" });
  });

  it("folds an update into a pending create", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(
      ops,
      op({ kind: "create", payload: { id: "t1", title: "new" } }),
    );
    ops = appendWithCoalescing(ops, op({ kind: "update", payload: { title: "renamed" } }));
    assert.equal(ops.length, 1);
    assert.equal(ops[0].kind, "create");
    assert.deepEqual(ops[0].payload, { id: "t1", title: "renamed" });
  });

  it("annihilates create+delete for a row the server never saw", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ kind: "create", payload: { id: "t1" } }));
    ops = appendWithCoalescing(ops, op({ kind: "update", payload: { title: "x" } }));
    ops = appendWithCoalescing(ops, op({ kind: "delete" }));
    assert.deepEqual(ops, []);
  });

  it("drops pending updates but keeps the delete for a server-known row", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ kind: "update", payload: { title: "x" } }));
    ops = appendWithCoalescing(ops, op({ kind: "delete" }));
    assert.equal(ops.length, 1);
    assert.equal(ops[0].kind, "delete");
  });

  it("does not coalesce across different entities or ids", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ entityId: "t1", payload: { title: "a" } }));
    ops = appendWithCoalescing(ops, op({ entityId: "t2", payload: { title: "b" } }));
    ops = appendWithCoalescing(
      ops,
      op({ entity: "project", entityId: "t1", payload: { name: "p" } }),
    );
    assert.equal(ops.length, 3);
  });

  it("preserves FIFO position when merging backwards", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ entityId: "t1", payload: { title: "a" } }));
    ops = appendWithCoalescing(ops, op({ entityId: "t2", payload: { title: "b" } }));
    ops = appendWithCoalescing(ops, op({ entityId: "t1", payload: { status: "done" } }));
    assert.equal(ops.length, 2);
    assert.equal(ops[0].entityId, "t1");
    assert.deepEqual(ops[0].payload, { title: "a", status: "done" });
    assert.equal(ops[1].entityId, "t2");
  });

  it("appends an update after a pending delete (local re-create)", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ kind: "delete" }));
    ops = appendWithCoalescing(ops, op({ kind: "update", payload: { title: "x" } }));
    assert.equal(ops.length, 2);
  });

  it("never mutates or removes ops inside the frozen prefix", () => {
    let ops: OutboxOp[] = [];
    ops = appendWithCoalescing(ops, op({ kind: "create", payload: { id: "t1" } }));
    // Head is in flight: an update must append, not merge into it...
    const afterUpdate = appendWithCoalescing(
      ops,
      op({ kind: "update", payload: { title: "x" } }),
      1,
    );
    assert.equal(afterUpdate.length, 2);
    assert.deepEqual(afterUpdate[0].payload, { id: "t1" });
    // ...and a delete must not annihilate the in-flight create.
    const afterDelete = appendWithCoalescing(ops, op({ kind: "delete" }), 1);
    assert.equal(afterDelete.length, 2);
    assert.equal(afterDelete[1].kind, "delete");
  });
});
