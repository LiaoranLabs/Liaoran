export type MutationAction = "INSERT" | "UPDATE" | "DELETE";
export type ActionCode = "I" | "U" | "D";

export interface TransactionInput {
  clientId: string;
  clientTxId: string;
  modelName: string;
  modelId: string;
  action: MutationAction;
  payload: Record<string, unknown>;
}

export interface MutateInput {
  batchId: string;
  transactions: TransactionInput[];
}

export interface MutateResult {
  success: boolean;
  lastSyncId: string;
  results: Array<{
    clientTxId: string;
    success: boolean;
    syncId?: string;
    error?: string;
  }>;
}

export interface SyncActionInsert {
  modelName: string;
  modelId: string;
  action: ActionCode;
  data: Record<string, unknown>;
  clientId: string | null;
  clientTxId: string | null;
}

export interface StoredSyncAction extends SyncActionInsert {
  id: bigint;
  groupId: string;
  createdAt: Date;
}

export interface SyncActionOutput {
  syncId: string;
  modelName: string;
  modelId: string;
  action: ActionCode;
  data: Record<string, unknown>;
  groupId: string;
  clientId?: string;
  clientTxId?: string;
  createdAt: Date;
}

export type SyncChangeRef = Pick<
  SyncActionOutput,
  "modelName" | "modelId" | "syncId"
>;

export interface AppliedMutationBatch {
  result: MutateResult;
  changes: SyncChangeRef[];
}

export interface DeltaPacket {
  lastSyncId: string;
  hasMore: boolean;
  actions: SyncActionOutput[];
}

/**
 * One authenticated scope. Implementations must serialize writes until commit,
 * enforce scope isolation, and bound payload bytes before materializing pages.
 * Nested transactions reuse the caller's session. No connection is held while
 * a bootstrap consumer waits for the next row.
 */
export interface SyncServerStorage {
  readonly scope: string;
  transaction<T>(run: () => Promise<T>): Promise<T>;
  getHead(): Promise<bigint>;
  getActionPage(
    after: bigint,
    limit: number,
  ): Promise<{ rows: StoredSyncAction[]; hasMore: boolean }>;
  getTouchedIds(
    after: bigint,
    modelName: string,
    ids: readonly string[],
  ): Promise<Set<string>>;
  /** Reload the authoritative row before appending its full canonical state. */
  appendAction(input: SyncActionInsert): Promise<StoredSyncAction>;
}

export interface SnapshotRow {
  id: string;
  data: Record<string, unknown>;
  /** Database-order primary key; never compare database collation in JS. */
  cursor: readonly string[];
}

export interface SyncServerModel {
  readPage(
    after: readonly string[] | null,
    limit: number,
  ): Promise<{ rows: SnapshotRow[]; hasMore: boolean }>;
  /** Runs after application validation, in the same transaction as the log. */
  write(transaction: TransactionInput): Promise<void>;
}

export type SyncServerModels = Record<string, SyncServerModel>;

function cursor(value: bigint): string {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("Unsafe sync cursor");
  return String(value);
}

function wireAction(
  scope: string,
  action: StoredSyncAction,
): SyncActionOutput {
  if (!scope || action.groupId !== scope)
    throw new Error("Sync action is outside the authenticated scope");
  return {
    syncId: cursor(action.id),
    modelName: action.modelName,
    modelId: action.modelId,
    action: action.action,
    data: action.data,
    groupId: scope,
    ...(action.clientId === null ? {} : { clientId: action.clientId }),
    ...(action.clientTxId === null
      ? {}
      : { clientTxId: action.clientTxId }),
    createdAt: action.createdAt,
  };
}

/** Read one bounded, committed prefix; an empty page can still cross ID gaps. */
export async function fetchDeltas(
  storage: SyncServerStorage,
  after: bigint,
  limit = 500,
): Promise<DeltaPacket> {
  if (!storage.scope) throw new Error("Missing sync scope");
  cursor(after);
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000)
    throw new Error("Invalid sync page limit");
  return storage.transaction(async () => {
    const head = await storage.getHead();
    cursor(head);
    if (after > head)
      throw new Error("Sync cursor exceeds the server head");
    const page = await storage.getActionPage(after, limit);
    if (page.rows.length > limit || (page.hasMore && !page.rows.length))
      throw new Error("Invalid sync action page");
    let previous = after;
    const actions = page.rows.map((row) => {
      if (row.id <= previous || row.id > head)
        throw new Error(
          "Sync action page is not an ordered committed prefix",
        );
      previous = row.id;
      return wireAction(storage.scope, row);
    });
    return {
      actions,
      hasMore: page.hasMore,
      lastSyncId: cursor(page.hasMore ? previous : head),
    };
  });
}

/**
 * Take a head fence, then page through canonical rows. Rows touched after that
 * fence are supplied by catch-up deltas instead. The application supplies the
 * generation and verifies that catch-up history survived before its end marker.
 */
export async function* streamBootstrap(
  storage: SyncServerStorage,
  models: SyncServerModels,
  schemaHash: string,
): AsyncGenerator<string> {
  if (!storage.scope || !schemaHash)
    throw new Error("Missing bootstrap scope");
  const head = await storage.transaction(() => storage.getHead());
  yield JSON.stringify({
    lastSyncId: cursor(head),
    schemaHash,
    subscribedSyncGroups: [storage.scope],
  });
  for (const [modelName, model] of Object.entries(models)) {
    let after: readonly string[] | null = null;
    for (;;) {
      const { rows, hasMore, touched } = await storage.transaction(
        async () => {
          const page = await model.readPage(after, 500);
          if (page.rows.length > 500 || (page.hasMore && !page.rows.length))
            throw new Error("Invalid bootstrap page");
          const touched = page.rows.length
            ? await storage.getTouchedIds(
                head,
                modelName,
                page.rows.map((row) => row.id),
              )
            : new Set<string>();
          return { ...page, touched };
        },
      );
      const next = rows.at(-1)?.cursor;
      if (next) {
        if (
          !next.length ||
          next.some((key) => typeof key !== "string") ||
          JSON.stringify(after) === JSON.stringify(next)
        )
          throw new Error("Bootstrap cursor did not advance");
        after = next;
      }
      for (const row of rows) {
        if (!touched.has(row.id))
          yield JSON.stringify({
            ...row.data,
            id: row.id,
            __class: modelName,
          });
      }
      if (!hasMore) break;
    }
  }
}

const actionCodes: Record<MutationAction, ActionCode> = {
  INSERT: "I",
  UPDATE: "U",
  DELETE: "D",
};

/**
 * An atomic write group. Durable request receipts are application-owned and
 * must surround this call in the same transaction. Errors abort the group.
 * Return only change references; callers may notify clients after their outer
 * transaction has committed, never during this function's nested transaction.
 */
export async function applyMutationBatch(
  storage: SyncServerStorage,
  models: SyncServerModels,
  input: MutateInput,
  options: {
    beforeTransaction?: (
      transaction: TransactionInput,
    ) => Promise<{ skipSyncId: bigint } | void>;
  } = {},
): Promise<AppliedMutationBatch> {
  if (
    !storage.scope ||
    !input.batchId ||
    !input.transactions.length ||
    input.transactions.length > 10_000
  )
    throw new Error("Missing mutation scope or identity");
  const clientId = input.transactions[0]!.clientId;
  const seen = new Set<string>();
  for (const tx of input.transactions) {
    if (
      !clientId ||
      tx.clientId !== clientId ||
      !tx.clientTxId ||
      !tx.modelId ||
      seen.has(tx.clientTxId) ||
      !Object.hasOwn(models, tx.modelName) ||
      !Object.hasOwn(actionCodes, tx.action)
    )
      throw new Error("Invalid atomic mutation group");
    seen.add(tx.clientTxId);
  }
  return storage.transaction(async () => {
    // A small patch may rewrite a large canonical row. Keep only identifiers
    // across the batch, never every full payload until commit.
    const changes: SyncChangeRef[] = [];
    for (const original of input.transactions) {
      const tx = { ...original, payload: { ...original.payload } };
      const prepared = await options.beforeTransaction?.(tx);
      if (prepared) {
        cursor(prepared.skipSyncId);
        continue;
      }
      await models[tx.modelName]!.write(tx);
      const action = await storage.appendAction({
        modelName: tx.modelName,
        modelId: tx.modelId,
        action: actionCodes[tx.action],
        data: tx.payload,
        clientId: tx.clientId,
        clientTxId: tx.clientTxId,
      });
      if (action.groupId !== storage.scope)
        throw new Error("Sync action is outside the authenticated scope");
      changes.push({
        modelName: action.modelName,
        modelId: action.modelId,
        syncId: cursor(action.id),
      });
    }
    const lastSyncId = cursor(await storage.getHead());
    const result: MutateResult = {
      success: true,
      lastSyncId,
      results: input.transactions.map((tx) => ({
        clientTxId: tx.clientTxId,
        success: true,
        syncId: lastSyncId,
      })),
    };
    return { result, changes };
  });
}
