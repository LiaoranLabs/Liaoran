export type SyncId = string;
export type TransactionAction = "I" | "U" | "D" | "A" | "V";
export type SyncActionType = TransactionAction | "C" | "G" | "S";
export type TransactionState =
  | "queued"
  | "sent"
  | "awaitingSync"
  | "completed"
  | "failed";

export interface Transaction {
  clientTxId: string;
  clientId: string;
  modelName: string;
  modelId: string;
  action: TransactionAction;
  payload: Record<string, unknown>;
  original?: Record<string, unknown>;
  state: TransactionState;
  createdAt: number;
  retryCount: number;
  lastError?: string;
  syncIdNeededForCompletion?: SyncId;
  batchIndex?: number;
  atomicGroupId?: string;
  atomicGroupSize?: number;
  syncGeneration?: string;
}

export interface TransactionBatch {
  batchId: string;
  transactions: Transaction[];
  createdAt: number;
}

export interface TransactionResult {
  clientTxId: string;
  success: boolean;
  syncId?: SyncId;
  error?: string;
  errorCode?: string;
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
  action: SyncActionType;
  data: Record<string, unknown>;
  groupId?: string;
  groups?: string[];
  clientTxId?: string;
  clientId?: string;
  createdAt?: Date;
  __class?: "SyncAction";
}

export interface DeltaPacket {
  lastSyncId: SyncId;
  actions: SyncAction[];
  hasMore?: boolean;
}

export interface ModelRow {
  modelName: string;
  data: Record<string, unknown>;
}

export interface BootstrapMetadata {
  lastSyncId?: SyncId;
  subscribedSyncGroups: string[];
  returnedModelsCount?: Record<string, number>;
  schemaHash?: string;
  databaseVersion?: number;
  raw?: Record<string, unknown>;
}

export interface BootstrapOptions {
  type?: "full" | "partial";
  onlyModels?: string[];
  schemaHash?: string;
  firstSyncId?: SyncId;
  syncGroups?: string[];
  noSyncPackets?: boolean;
  useCFCaching?: boolean;
  noCache?: boolean;
  modelsHash?: string;
}

export type SyncClientState =
  | "disconnected"
  | "connecting"
  | "bootstrapping"
  | "syncing"
  | "error";
export type ConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";
export interface SubscribeOptions {
  afterSyncId: SyncId;
  groups: string[];
}
export interface DeltaSubscription extends AsyncIterable<DeltaPacket> {
  unsubscribe(): void;
}
export type BatchRequest =
  | {
      modelName: string;
      indexedKey: string;
      keyValue: string;
      groupId?: never;
    }
  | {
      modelName: string;
      groupId: string;
      indexedKey?: never;
      keyValue?: never;
    };
export interface BatchLoadOptions {
  firstSyncId: SyncId;
  requests: BatchRequest[];
}

export type LoadStrategy =
  | "instant"
  | "lazy"
  | "partial"
  | "explicitlyRequested"
  | "local";
export type PartialLoadMode = "full" | "regular" | "lowPriority";
export interface PropertySerializer<T = unknown> {
  serialize(value: T): unknown;
  deserialize(value: unknown): T;
}
export interface FieldDefinition {
  type?: string;
  indexed?: boolean;
  nullable?: boolean;
  serializer?: PropertySerializer;
  lazy?: boolean;
  ephemeral?: boolean;
}
export interface RelationDefinition extends Omit<FieldDefinition, "type"> {
  kind?: string;
  type?: string;
  model: string;
  foreignKey?: string;
  inverseProperty?: string;
  through?: string;
}
export interface ModelIndexDefinition {
  fields: string[];
  unique?: boolean;
}
export interface ModelDefinition {
  name?: string;
  loadStrategy?: LoadStrategy;
  partialLoadMode?: PartialLoadMode;
  usedForPartialIndexes?: boolean;
  schemaVersion?: number;
  tableName?: string;
  primaryKey?: string;
  groupKey?: string;
  fields?: Record<string, FieldDefinition>;
  relations?: Record<string, RelationDefinition>;
  indexes?: ModelIndexDefinition[];
}
export interface SchemaDefinition {
  models: Record<string, ModelDefinition>;
}
export interface ModelMetadata extends Omit<
  ModelDefinition,
  "fields" | "relations"
> {
  name: string;
  loadStrategy: LoadStrategy;
}
export interface PropertyMetadata extends Omit<
  FieldDefinition,
  "ephemeral"
> {
  type: string;
  referenceModel?: string;
  foreignKey?: string;
  inverseProperty?: string;
  through?: string;
}
export interface ModelRegistrySnapshot {
  models: Record<
    string,
    { meta: ModelMetadata; properties: Record<string, PropertyMetadata> }
  >;
}
