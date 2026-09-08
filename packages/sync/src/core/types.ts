export type SyncId = string;

export interface Transaction {
  clientTxId: string;
  clientId: string;
  modelName: string;
  modelId: string;
  action: "I" | "U" | "D";
  payload: Record<string, unknown>;
  state: "queued" | "awaitingSync";
  syncIdNeededForCompletion?: SyncId;
  atomicGroupId?: string;
  atomicGroupSize?: number;
  syncGeneration?: string;
}

export interface TransactionBatch {
  batchId: string;
  transactions: Transaction[];
}

export interface TransactionResult {
  clientTxId: string;
  success: boolean;
  syncId?: SyncId;
  error?: string;
}

export interface MutateResult {
  success: boolean;
  lastSyncId: SyncId;
  results: TransactionResult[];
  generation?: string;
}

export interface SyncAction {
  id: SyncId;
  modelName: string;
  modelId: string;
  action: Transaction["action"];
  data: Record<string, unknown>;
  groupId?: string;
  clientTxId?: string;
  clientId?: string;
  createdAt?: Date;
}

export interface DeltaPacket {
  lastSyncId: SyncId;
  actions: SyncAction[];
  hasMore: boolean;
}

export interface ModelRow {
  modelName: string;
  data: Record<string, unknown>;
}

export interface BootstrapMetadata {
  lastSyncId?: SyncId;
  raw?: Record<string, unknown>;
}

export type ConnectionState =
  "disconnected" | "connecting" | "connected" | "reconnecting" | "error";
export interface SubscribeOptions {
  afterSyncId: SyncId;
}
export interface DeltaSubscription extends AsyncIterable<DeltaPacket> {
  unsubscribe(): void;
}
export type LoadStrategy =
  "instant" | "lazy" | "partial" | "explicitlyRequested" | "local";
export interface ModelDefinition {
  loadStrategy?: LoadStrategy;
}
export interface SchemaDefinition {
  models: Record<string, ModelDefinition>;
}
