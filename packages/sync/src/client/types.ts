import type {
  BootstrapMetadata,
  ConnectionState,
  DeltaPacket,
  DeltaSubscription,
  ModelRow,
  MutateResult,
  SchemaDefinition,
  SubscribeOptions,
  Transaction,
  TransactionBatch,
} from "../core/index.ts";

export interface StorageMeta {
  lastSyncId: string;
  generation?: string;
  clientId?: string;
  bootstrapComplete?: boolean;
}
export interface BatchOperation {
  type: "put" | "delete";
  modelName: string;
  id?: string;
  data?: Record<string, unknown>;
}
export interface StorageAdapter {
  open(): Promise<void>;
  close(): Promise<void>;
  getAll<T>(modelName: string): Promise<T[]>;
  getMeta(): Promise<StorageMeta>;
  setMeta(meta: Partial<StorageMeta>): Promise<void>;
  getOutbox(): Promise<Transaction[]>;
  addToOutboxBatch(transactions: Transaction[]): Promise<void>;
  updateOutboxBatch(
    updates: { clientTxId: string; updates: Partial<Transaction> }[],
  ): Promise<void>;
  removeFromOutboxBatch(clientTxIds: string[]): Promise<void>;
  commitSyncBatch(
    operations: BatchOperation[],
    meta: Partial<StorageMeta>,
    expected?: { lastSyncId: string; generation?: string },
  ): Promise<void>;
  replaceBootstrap(
    rows: AsyncGenerator<ModelRow, BootstrapMetadata, unknown>,
    isCurrent: () => boolean,
  ): Promise<BootstrapMetadata>;
}
export interface TransportAdapter {
  bootstrap(): AsyncGenerator<ModelRow, BootstrapMetadata, unknown>;
  mutate(batch: TransactionBatch): Promise<MutateResult>;
  fetchDeltas(after: string, limit?: number): Promise<DeltaPacket>;
  subscribe(options: SubscribeOptions): DeltaSubscription;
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
export interface SyncClientOptions {
  storage: StorageAdapter;
  transport: TransportAdapter;
  schema: SchemaDefinition;
  batchDelay?: number;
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
  onEvent(listener: (event: SyncClientEvent) => void): () => void;
}
