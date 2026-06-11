import type { OutboxOp } from "./types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergePayload(base: unknown, patch: unknown): unknown {
  if (isRecord(base) && isRecord(patch)) return { ...base, ...patch };
  return patch ?? base;
}

/**
 * Appends an op, coalescing against the queue so offline bursts stay
 * bounded (a drag-reorder storm is hundreds of orderNums patches to
 * the same task):
 * - update after pending create  → folds into the create payload
 * - update after pending update  → merges into that update's delta
 * - delete after pending create  → annihilates both (server never saw it)
 * - delete after pending updates → drops the updates, keeps the delete
 *
 * Coalescing always merges into the EARLIER op's queue position, so
 * cross-entity FIFO ordering (e.g. create-project before create-task)
 * is preserved.
 *
 * `frozenPrefix` marks ops the drainer may currently be executing —
 * those must not be mutated or removed (mutating an op whose request
 * is already in flight would silently lose the difference).
 */
export function appendWithCoalescing(
  ops: readonly OutboxOp[],
  op: OutboxOp,
  frozenPrefix = 0,
): OutboxOp[] {
  const sameEntity = (candidate: OutboxOp): boolean =>
    candidate.entity === op.entity && candidate.entityId === op.entityId;

  if (op.kind === "update") {
    for (let index = ops.length - 1; index >= frozenPrefix; index -= 1) {
      const prior = ops[index];
      if (!sameEntity(prior)) continue;
      if (prior.kind === "create" || prior.kind === "update") {
        const next = [...ops];
        next[index] = {
          ...prior,
          payload: mergePayload(prior.payload, op.payload),
        };
        return next;
      }
      // Prior op is a delete — a later update for the same id means a
      // local re-create happened in between; fall through to append.
      break;
    }
    return [...ops, op];
  }

  if (op.kind === "delete") {
    const hadPendingCreate = ops.some(
      (candidate, index) =>
        index >= frozenPrefix && sameEntity(candidate) && candidate.kind === "create",
    );
    const next = ops.filter(
      (candidate, index) => index < frozenPrefix || !sameEntity(candidate),
    );
    // If the row was created in this offline session the server never
    // saw it; dropping the create is the whole delete.
    if (!hadPendingCreate) next.push(op);
    return next;
  }

  return [...ops, op];
}
