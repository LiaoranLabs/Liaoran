import type {
  Transaction,
  TransactionAction,
  TransactionBatch,
} from "./types.ts";

export function generateUUID(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  )
    return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (
    typeof crypto === "undefined" ||
    typeof crypto.getRandomValues !== "function"
  )
    throw new Error(
      "Secure random generation is required for sync transaction IDs",
    );
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function copyValue<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(copyValue) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, copyValue(item)]),
    ) as T;
  return value;
}

function transaction(
  clientId: string,
  modelName: string,
  modelId: string,
  action: TransactionAction,
  payload: Record<string, unknown>,
  original?: Record<string, unknown>,
): Transaction {
  return {
    clientTxId: generateUUID(),
    clientId,
    modelName,
    modelId,
    action,
    payload: copyValue(payload),
    ...(original === undefined ? {} : { original: copyValue(original) }),
    state: "queued",
    createdAt: Date.now(),
    retryCount: 0,
  };
}
export function createInsertTransaction(
  clientId: string,
  modelName: string,
  modelId: string,
  data: Record<string, unknown>,
): Transaction {
  return transaction(clientId, modelName, modelId, "I", data);
}
export function createUpdateTransaction(
  clientId: string,
  modelName: string,
  modelId: string,
  changes: Record<string, unknown>,
  original: Record<string, unknown>,
): Transaction {
  return transaction(clientId, modelName, modelId, "U", changes, original);
}
export function createDeleteTransaction(
  clientId: string,
  modelName: string,
  modelId: string,
  original: Record<string, unknown>,
): Transaction {
  return transaction(clientId, modelName, modelId, "D", {}, original);
}
export function createTransactionBatch(
  transactions: Transaction[],
): TransactionBatch {
  return {
    batchId: generateUUID(),
    transactions: copyValue(transactions),
    createdAt: Date.now(),
  };
}
export function replaceUndefinedWithNull(
  data: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      value === undefined ? null : value,
    ]),
  );
}
export function createUndoTransaction(
  tx: Transaction,
  clientId = tx.clientId,
): Transaction | null {
  if (tx.action === "I")
    return createDeleteTransaction(
      clientId,
      tx.modelName,
      tx.modelId,
      tx.payload,
    );
  if (tx.action === "D")
    return tx.original
      ? createInsertTransaction(
          clientId,
          tx.modelName,
          tx.modelId,
          tx.original,
        )
      : null;
  if (tx.action === "U" && tx.original) {
    const payload = Object.fromEntries(
      Object.keys(tx.payload).map((key) => [
        key,
        tx.original![key] ?? null,
      ]),
    );
    return createUpdateTransaction(
      clientId,
      tx.modelName,
      tx.modelId,
      payload,
      tx.payload,
    );
  }
  return null;
}
