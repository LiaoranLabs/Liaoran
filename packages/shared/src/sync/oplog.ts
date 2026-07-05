import { z } from "zod";
import { sha256Digest } from "../util/crypto-polyfill.ts";

const SYNC_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
export const GENESIS_SYNC_HASH =
  "sha256:0000000000000000000000000000000000000000000000000000000000000000";
export const SyncHashSchema = z.string().regex(SYNC_HASH_PATTERN);
export type SyncHash = z.infer<typeof SyncHashSchema>;

export const SyncEntitySchema = z.enum(["sql"]);
export type SyncEntity = z.infer<typeof SyncEntitySchema>;

export const SyncOpKindSchema = z.enum(["exec"]);
export type SyncOpKind = z.infer<typeof SyncOpKindSchema>;
const SyncOpBaseSchema = z.object({
  opId: z.string().min(1),
  clientId: z.string().min(1),
  entityId: z.string().min(1),
  payloadHash: SyncHashSchema,
  hlc: z.string().min(1).optional(),
  createdAt: z.string().min(1),
});

export const SqlParamSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);
export type SqlParam = z.infer<typeof SqlParamSchema>;

export const SqlStatementSyncPayloadSchema = z.object({
  sql: z.string().min(1),
  params: z.array(SqlParamSchema).default([]),
});
export type SqlStatementSyncPayload = z.infer<
  typeof SqlStatementSyncPayloadSchema
>;

export const SqlExecSyncPayloadSchema = z.object({
  statements: z.array(SqlStatementSyncPayloadSchema).min(1).max(50),
});
export type SqlExecSyncPayload = z.infer<typeof SqlExecSyncPayloadSchema>;

export const ClientSqlExecOpSchema = SyncOpBaseSchema.extend({
  entity: z.literal("sql"),
  entityId: z.literal("user-db"),
  kind: z.literal("exec"),
  payload: SqlExecSyncPayloadSchema,
});

export const ClientSyncOpSchema = ClientSqlExecOpSchema;
export type ClientSyncOp = z.infer<typeof ClientSyncOpSchema>;

export const SequencedSyncOpSchema = ClientSqlExecOpSchema.extend({
  seq: z.number().int().positive(),
  parentHash: SyncHashSchema,
  hash: SyncHashSchema,
  applied: z.boolean(),
});
export type SequencedSyncOp = z.infer<typeof SequencedSyncOpSchema>;

type ClientSyncOpBuildInput = Omit<ClientSyncOp, "payloadHash"> & {
  payloadHash?: SyncHash;
} & Record<string, unknown>;

function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const object = value as Record<string, unknown>;
    const entries = Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

async function sha256(value: unknown): Promise<SyncHash> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await sha256Digest(bytes);
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `sha256:${hex}`;
}

export async function hashSyncPayload(
  payload: ClientSyncOp["payload"],
): Promise<SyncHash> {
  return sha256(payload);
}

export async function buildClientSyncOp(
  input: ClientSyncOpBuildInput,
): Promise<ClientSyncOp> {
  const { payloadHash: _payloadHash, hlc: _hlc, ...rest } = input;
  return ClientSyncOpSchema.parse({
    ...rest,
    payloadHash: await hashSyncPayload(rest.payload),
  });
}

const ClientSyncOpBuildInputSchema = z.object({
  opId: z.string().min(1),
  clientId: z.string().min(1),
  entity: z.literal("sql"),
  entityId: z.literal("user-db"),
  kind: z.literal("exec"),
  payloadHash: SyncHashSchema.optional(),
  hlc: z.string().min(1).optional(),
  payload: SqlExecSyncPayloadSchema,
  createdAt: z.string().min(1),
});

export async function normalizeClientSyncOp(
  input: unknown,
): Promise<ClientSyncOp> {
  const raw = ClientSyncOpBuildInputSchema.parse(input);
  const op = await buildClientSyncOp(raw);
  if (raw.payloadHash && raw.payloadHash !== op.payloadHash) {
    throw new Error(
      `Sync op payload hash mismatch for ${op.opId}: expected ${op.payloadHash}, received ${raw.payloadHash}`,
    );
  }
  return op;
}

export async function verifyClientSyncOpPayloadHash(
  op: ClientSyncOp,
): Promise<void> {
  const expected = await hashSyncPayload(op.payload);
  if (op.payloadHash !== expected) {
    throw new Error(
      `Sync op payload hash mismatch for ${op.opId}: expected ${expected}, received ${op.payloadHash}`,
    );
  }
}

function sequencedHashMaterial(op: Omit<SequencedSyncOp, "hash">) {
  return {
    seq: op.seq,
    parentHash: op.parentHash,
    opId: op.opId,
    clientId: op.clientId,
    entity: op.entity,
    entityId: op.entityId,
    kind: op.kind,
    payloadHash: op.payloadHash,
    ...(op.hlc ? { hlc: op.hlc } : {}),
    createdAt: op.createdAt,
    applied: op.applied,
  };
}

export async function hashSequencedSyncOp(
  op: Omit<SequencedSyncOp, "hash">,
): Promise<SyncHash> {
  return sha256(sequencedHashMaterial(op));
}

export async function buildSequencedSyncOp(params: {
  op: ClientSyncOp;
  seq: number;
  parentHash: SyncHash;
  applied?: boolean;
}): Promise<SequencedSyncOp> {
  const op = ClientSyncOpSchema.parse(params.op);
  await verifyClientSyncOpPayloadHash(op);
  const sequenced = {
    ...op,
    seq: params.seq,
    parentHash: params.parentHash,
    applied: params.applied ?? true,
  };
  return SequencedSyncOpSchema.parse({
    ...sequenced,
    hash: await hashSequencedSyncOp(sequenced),
  });
}

export async function verifySequencedSyncOp(
  op: SequencedSyncOp,
  expectedParentHash?: SyncHash,
): Promise<void> {
  const parsed = SequencedSyncOpSchema.parse(op);
  if (expectedParentHash && parsed.parentHash !== expectedParentHash) {
    throw new Error(
      `Sync op parent hash mismatch for seq ${parsed.seq}: expected ${expectedParentHash}, received ${parsed.parentHash}`,
    );
  }
  await verifyClientSyncOpPayloadHash(parsed);
  const { hash: receivedHash, ...withoutHash } = parsed;
  const expectedHash = await hashSequencedSyncOp(withoutHash);
  if (receivedHash !== expectedHash) {
    throw new Error(
      `Sync op hash mismatch for seq ${parsed.seq}: expected ${expectedHash}, received ${receivedHash}`,
    );
  }
}

export const SyncHelloMessageSchema = z.object({
  t: z.literal("hello"),
  clientId: z.string().min(1),
  since: z.number().int().nonnegative().default(0),
  pending: z.array(ClientSyncOpSchema).default([]),
});
export type SyncHelloMessage = z.infer<typeof SyncHelloMessageSchema>;

export const SyncWelcomeMessageSchema = z.object({
  t: z.literal("welcome"),
  head: z.number().int().nonnegative(),
});
export type SyncWelcomeMessage = z.infer<typeof SyncWelcomeMessageSchema>;

export const SyncOpMessageSchema = z.object({
  t: z.literal("op"),
  op: SequencedSyncOpSchema,
});
export type SyncOpMessage = z.infer<typeof SyncOpMessageSchema>;

export const SyncAckMessageSchema = z.object({
  t: z.literal("ack"),
  opId: z.string().min(1),
  seq: z.number().int().positive(),
  applied: z.boolean(),
  result: z.unknown().optional(),
});
export type SyncAckMessage = z.infer<typeof SyncAckMessageSchema>;

export const SyncCatchupMessageSchema = z.object({
  t: z.literal("catchup"),
  ops: z.array(SequencedSyncOpSchema),
  head: z.number().int().nonnegative(),
});
export type SyncCatchupMessage = z.infer<typeof SyncCatchupMessageSchema>;

export const SyncClientMessageSchema = z.union([
  SyncHelloMessageSchema,
  z.object({ t: z.literal("op"), op: ClientSyncOpSchema }),
]);
export type SyncClientMessage = z.infer<typeof SyncClientMessageSchema>;

export const SyncServerMessageSchema = z.union([
  SyncWelcomeMessageSchema,
  SyncOpMessageSchema,
  SyncAckMessageSchema,
  SyncCatchupMessageSchema,
]);
export type SyncServerMessage = z.infer<typeof SyncServerMessageSchema>;

export const SYNC_UPGRADE_REQUIRED_ERROR = "upgrade_required";
/** HTTP status the server answers with when the client's schema version is below the supported minimum. */
export const SYNC_UPGRADE_REQUIRED_STATUS = 426;

export const SyncUpgradeRequiredResponseSchema = z.object({
  ok: z.literal(false),
  error: z.literal(SYNC_UPGRADE_REQUIRED_ERROR),
  minSchemaVersion: z.string().min(1),
  serverSchemaVersion: z.string().min(1),
});
export type SyncUpgradeRequiredResponse = z.infer<
  typeof SyncUpgradeRequiredResponseSchema
>;

export const SyncPushRequestSchema = z.object({
  ops: z.array(ClientSyncOpSchema).min(1),
  /** The pushing client's local DB schema version; absent on legacy clients. */
  schemaVersion: z.string().min(1).optional(),
});
export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export async function normalizeSyncPushRequest(
  input: unknown,
): Promise<SyncPushRequest> {
  const raw = z
    .object({
      ops: z.array(z.unknown()).min(1),
      schemaVersion: z.string().min(1).optional(),
    })
    .parse(input);
  return {
    ops: await Promise.all(raw.ops.map((op) => normalizeClientSyncOp(op))),
    ...(raw.schemaVersion ? { schemaVersion: raw.schemaVersion } : {}),
  };
}

export const SyncPushResultSchema = z.object({
  op: SequencedSyncOpSchema,
  result: z.unknown().optional(),
});
export type SyncPushResult = z.infer<typeof SyncPushResultSchema>;

export const SyncPushResponseSchema = z.object({
  ok: z.literal(true),
  head: z.number().int().nonnegative(),
  results: z.array(SyncPushResultSchema),
});
export type SyncPushResponse = z.infer<typeof SyncPushResponseSchema>;

export const SyncPullDiffResponseSchema = z.object({
  ok: z.literal(true),
  ops: z.array(SequencedSyncOpSchema),
  head: z.number().int().nonnegative(),
  headHash: SyncHashSchema,
});

export const SYNC_BOOTSTRAP_TABLES = [
  "projects",
  "sections",
  "tasks",
  "labels",
  "task_labels",
  "comments",
  "notifications",
] as const;
export const SyncBootstrapTableSchema = z.enum(SYNC_BOOTSTRAP_TABLES);
export type SyncBootstrapTable = z.infer<typeof SyncBootstrapTableSchema>;

export const SyncBootstrapSqlDumpSchema = z.object({
  format: z.literal("sqlite-sql"),
  url: z.string().min(1),
  expiresAt: z.string().min(1).optional(),
  tables: z.array(SyncBootstrapTableSchema).min(1),
});
export type SyncBootstrapSqlDump = z.infer<
  typeof SyncBootstrapSqlDumpSchema
>;

export const SyncBootstrapBaselineSchema = z.object({
  seq: z.number().int().nonnegative(),
  headHash: SyncHashSchema,
  schemaVersion: z.string().min(1),
  createdAt: z.string().min(1),
  dump: SyncBootstrapSqlDumpSchema,
});
export type SyncBootstrapBaseline = z.infer<
  typeof SyncBootstrapBaselineSchema
>;

export const SyncBootstrapPendingResponseSchema = z.object({
  ok: z.literal(true),
  status: z.literal("pending"),
  retryAfterMs: z.number().int().positive().optional(),
  head: z.number().int().nonnegative(),
  headHash: SyncHashSchema,
});
export type SyncBootstrapPendingResponse = z.infer<
  typeof SyncBootstrapPendingResponseSchema
>;

export const SyncBootstrapReadyResponseSchema = z.object({
  ok: z.literal(true),
  status: z.literal("ready"),
  baseline: SyncBootstrapBaselineSchema,
  ops: z.array(SequencedSyncOpSchema),
  head: z.number().int().nonnegative(),
  headHash: SyncHashSchema,
});
export type SyncBootstrapReadyResponse = z.infer<
  typeof SyncBootstrapReadyResponseSchema
>;

export const SyncPullResponseSchema = z.union([
  SyncBootstrapReadyResponseSchema,
  SyncPullDiffResponseSchema,
]);
export type SyncPullResponse = z.infer<typeof SyncPullResponseSchema>;

export const SyncBootstrapResponseSchema = z.discriminatedUnion("status", [
  SyncBootstrapPendingResponseSchema,
  SyncBootstrapReadyResponseSchema,
]);
export type SyncBootstrapResponse = z.infer<
  typeof SyncBootstrapResponseSchema
>;
