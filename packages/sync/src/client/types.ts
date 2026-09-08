import type {
  BootstrapMetadata,
  BootstrapOptions,
  ConnectionState,
  DeltaPacket,
  DeltaSubscription,
  ModelRow,
  MutateResult,
  SchemaDefinition,
  SubscribeOptions,
  SyncAction,
  Transaction,
  TransactionBatch,
} from "../core/index.ts";

export interface StorageMeta {
  lastSyncId: string;
  firstSyncId?: string;
  generation?: string;
  clientId?: string;
  bootstrapComplete?: boolean;
  lastSyncAt?: number;
  updatedAt?: number;
}
export interface StorageOptions {
  name?: string;
  schema?: SchemaDefinition;
}
export interface BatchOperation {
  type: "put" | "delete";
  modelName: string;
  id?: string;
  data?: Record<string, unknown>;
}
export interface StorageAdapter {
  open(options?: StorageOptions): Promise<void>;
  close(): Promise<void>;
  get<T>(modelName: string, id: string): Promise<T | null>;
  getAll<T>(modelName: string): Promise<T[]>;
  put<T extends Record<string, unknown>>(
    modelName: string,
    row: T,
  ): Promise<void>;
  delete(modelName: string, id: string): Promise<void>;
  getByIndex<T>(modelName: string, index: string, key: unknown): Promise<T[]>;
  count(modelName: string): Promise<number>;
  writeBatch(operations: BatchOperation[]): Promise<void>;
  getMeta(): Promise<StorageMeta>;
  setMeta(meta: Partial<StorageMeta>): Promise<void>;
  getOutbox(): Promise<Transaction[]>;
  addToOutbox(transaction: Transaction): Promise<void>;
  addToOutboxBatch(transactions: Transaction[]): Promise<void>;
  updateOutboxTransaction(
    clientTxId: string,
    updates: Partial<Transaction>,
  ): Promise<void>;
  updateOutboxBatch(
    updates: { clientTxId: string; updates: Partial<Transaction> }[],
  ): Promise<void>;
  removeFromOutbox(clientTxId: string): Promise<void>;
  removeFromOutboxBatch(clientTxIds: string[]): Promise<void>;
  commitSyncBatch(
    operations: BatchOperation[],
    meta: Partial<StorageMeta>,
    actions: SyncAction[],
    expected?: { lastSyncId: string; generation?: string },
  ): Promise<void>;
  replaceBootstrap?(
    rows: AsyncGenerator<ModelRow, BootstrapMetadata, unknown>,
    isCurrent: () => boolean,
    metaBase: Partial<StorageMeta>,
  ): Promise<BootstrapMetadata>;
  clear(options?: { preserveOutbox?: boolean }): Promise<void>;
}
export interface TransportAdapter {
  bootstrap(
    options: BootstrapOptions,
  ): AsyncGenerator<ModelRow, BootstrapMetadata, unknown>;
  batchLoad(...args: unknown[]): AsyncIterable<ModelRow>;
  mutate(batch: TransactionBatch): Promise<MutateResult>;
  fetchDeltas(
    after: string,
    limit?: number,
    groups?: string[],
  ): Promise<DeltaPacket>;
  subscribe(options: SubscribeOptions): DeltaSubscription;
  getConnectionState(): ConnectionState;
  onConnectionStateChange(
    callback: (state: ConnectionState) => void,
  ): () => void;
  close(): Promise<void>;
}
export interface AtomicModelMutation {
  modelName: string;
  modelId: string;
  action: "I" | "U" | "D";
  payload: Record<string, unknown>;
}
export type SyncClientEvent =
  | { type: "syncStart" }
  | { type: "syncComplete"; lastSyncId: string }
  | { type: "syncError"; error: Error }
  | { type: "connectionChange"; state: ConnectionState }
  | { type: "outboxChange"; pendingCount: number }
  | {
      type: "modelChange";
      modelName: string;
      modelId: string;
      action: "insert" | "update" | "delete";
    }
  | {
      type: "mutationRejected";
      modelName: string;
      modelId: string;
      action: Transaction["action"];
      error: string;
      transaction: Transaction;
    };
export interface QueryOptions<T> {
  where?: (row: T) => boolean;
  orderBy?: (left: T, right: T) => number;
  includeArchived?: boolean;
  offset?: number;
  limit?: number;
}
export interface QueryResult<T> {
  data: T[];
  hasMore: boolean;
  totalCount: number;
}
export interface SyncClientOptions {
  storage: StorageAdapter;
  transport: TransportAdapter;
  schema: SchemaDefinition;
  bootstrapMode?: "local";
  optimistic?: true;
  batchMutations?: true;
  batchDelay?: number;
  rebaseStrategy?: "client-wins";
  fieldLevelConflicts?: true;
  withholdUnconfirmedAfterBootstrap?: false;
}
export interface SyncClient {
  readonly lastSyncId: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  syncNow(): Promise<void>;
  mutateAtomic(
    operations: readonly AtomicModelMutation[],
  ): Promise<Transaction[]>;
  getCached<T extends Record<string, unknown>>(
    modelName: string,
    modelId: string,
  ): T | null;
  getIdentityMap<T extends Record<string, unknown>>(
    modelName: string,
  ): Map<string, T>;
  getAll<T extends Record<string, unknown>>(modelName: string): Promise<T[]>;
  query<T extends Record<string, unknown>>(
    modelName: string,
    options?: QueryOptions<T>,
  ): Promise<QueryResult<T>>;
  onEvent(listener: (event: SyncClientEvent) => void): () => void;
}
