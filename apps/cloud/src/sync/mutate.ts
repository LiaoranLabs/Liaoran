import {
  PENDING_COMMENT_AUTHOR_ID,
  CanonicalEntityChangeSchema,
  SYNC_ENTITY_COLUMNS,
  SYNC_PRIMARY_KEYS,
  SyncEntityRefSchema,
  syncModelName,
  keyFromModelId,
  modelIdFromKey,
  toSyncModelRow,
  type SyncEntityRef,
  type TaskSyncRow,
} from "@liaoran/shared";
import {
  applyMutationBatch,
  type MutateInput,
  type MutateResult,
  type TransactionInput,
} from "@liaoran/sync/server";
import { z } from "zod";
import type { PostgresStore } from "../db/postgres";
import { EntityMutationRejectedError } from "./errors";
import { findProjectSection } from "../services/task-section";
import { resolveTaskAssignee, TaskAssigneeError } from "../services/task-assignee";
import { captureTaskRunOwners, stopHandedOffTaskRuns } from "../services/task-owner-handoff";
import { addTaskParticipant } from "../services/task-participants";
import {
  trackTeamTaskUpdate,
  writeTeamTaskNotifications,
  type TeamTaskActivity,
  type TeamTaskContext,
} from "../services/team-task-notification";
import { createSyncModels, TenantSyncStorage } from "./engine-adapter";
import {
  assertCanonicalSize,
  EntityStateTooLargeError,
  first,
  getEntitySyncHead,
  readCanonicalRow,
  readOrCreateSyncGeneration,
} from "./state";

const scalar = z.union([z.string(), z.number().finite(), z.null()]);
export const SyncMutationRequestSchema = z
  .object({
    batchId: z.string().min(1).max(200),
    transactions: z
      .array(z.unknown())
      .min(1)
      .max(10_000)
      .pipe(
        z.array(
          z
            .object({
              clientId: z.string().min(1).max(200),
              clientTxId: z.string().min(1).max(200),
              modelName: z.string(),
              modelId: z.string().min(1).max(2048),
              action: z.enum(["INSERT", "UPDATE", "DELETE"]),
              payload: z.record(z.string(), scalar),
            })
            .strict(),
        ),
      ),
  })
  .strict();
export type SyncMutationResult = MutateResult & { generation: string };

function acceptedResult(
  operationIds: readonly string[],
  generation: string,
  head: number,
): SyncMutationResult {
  if (!Number.isSafeInteger(head) || head < 0)
    throw new Error("Invalid receipt acknowledgement position");
  const syncId = String(head);
  return {
    success: true,
    generation,
    lastSyncId: syncId,
    results: operationIds.map((clientTxId) => ({
      clientTxId,
      success: true,
      syncId,
    })),
  };
}

function invalid(
  message: string,
  code = "invalid_mutation",
  status: 400 | 409 | 422 = 422,
): never {
  throw new EntityMutationRejectedError(message, status, code);
}

async function hashRequest(request: MutateInput, actorUserId?: string) {
  const input = JSON.stringify(
    request.transactions.map((tx) => ({
      ...tx,
      payload: Object.fromEntries(
        Object.entries(tx.payload).sort(([a], [b]) => a.localeCompare(b)),
      ),
    })),
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(actorUserId ? JSON.stringify([actorUserId, input]) : input),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Business validation runs inside the canonical write and log transaction. */
async function prepareTransaction(
  storage: PostgresStore,
  tx: TransactionInput,
  actorUserId?: string,
  teamActivity?: TeamTaskActivity,
) {
  let ref: SyncEntityRef;
  try {
    const entity = syncModelName(tx.modelName);
    ref = SyncEntityRefSchema.parse({
      entity,
      key: keyFromModelId(entity, tx.modelId),
    });
    if (modelIdFromKey(entity, ref.key) !== tx.modelId)
      invalid("Noncanonical model ID");
  } catch {
    return invalid("Invalid model or primary key", "invalid_mutation_key", 400);
  }
  const keys: readonly string[] = SYNC_PRIMARY_KEYS[ref.entity];
  const keyIndexes = new Map(keys.map((key, index) => [key, index]));
  const allowed = new Set(
    SYNC_ENTITY_COLUMNS[ref.entity].map(({ property }) => property),
  );
  const payload = { ...tx.payload };
  if (ref.entity === "labels" || ref.entity === "task_labels") {
    if (payload.id !== undefined && payload.id !== tx.modelId)
      invalid("Synthetic ID cannot change");
    delete payload.id;
  }
  for (const [field, value] of Object.entries(payload)) {
    if (!allowed.has(field))
      invalid("Unknown mutation field", "invalid_mutation_field");
    const keyIndex = keyIndexes.get(field);
    if (
      keyIndex !== undefined &&
      (tx.action === "UPDATE" || value !== ref.key[keyIndex])
    )
      invalid("Primary key cannot change", "invalid_mutation_field");
  }
  if (
    [...ref.key, ...Object.values(payload)].some(
      (value) => typeof value === "string" && value.includes("\0"),
    )
  )
    invalid("PostgreSQL text cannot contain NUL", "invalid_mutation_text");
  const previous = await readCanonicalRow(storage.sql, ref.entity, ref.key);
  if (actorUserId && tx.action !== "DELETE") {
    if (allowed.has("revBy")) payload.revBy = actorUserId;
    if (ref.entity === "comments") {
      if (tx.action === "INSERT") payload.userId = actorUserId;
      else if (payload.userId !== undefined && payload.userId !== previous?.userId) {
        if (payload.userId === PENDING_COMMENT_AUTHOR_ID && previous?.userId === actorUserId)
          payload.userId = actorUserId;
        else invalid("Comment author cannot change", "invalid_comment_author");
      }
    }
  }
  if (tx.action === "DELETE") {
    if (!previous)
      return { skipSyncId: BigInt(await getEntitySyncHead(storage.sql)) };
    if (ref.entity === "tasks") {
      teamActivity?.updates.delete(tx.modelId);
      if (actorUserId !== storage.tenantKey)
        await storage.sql.exec(`DELETE FROM task_members WHERE task_id = $1`, tx.modelId);
    }
    if (ref.entity === "comments") teamActivity?.comments.delete(tx.modelId);
    tx.payload = Object.fromEntries(
      keys.map((key, index) => [key, ref.key[index]!]),
    );
    return;
  }
  if (tx.action === "UPDATE" && !previous)
    invalid("Entity no longer exists", "entity_missing", 409);
  if (ref.entity === "tasks" && (tx.action === "INSERT" || payload.assigneeId !== undefined)) {
    try {
      const assignee = await resolveTaskAssignee(
        storage.sql,
        storage.tenantKey!,
        payload.assigneeId as string | null | undefined,
        tx.action === "INSERT" ? actorUserId : undefined,
      );
      payload.assigneeId = assignee.assigneeId;
      if (assignee.human) payload.trigger = null;
    } catch (error) {
      if (error instanceof TaskAssigneeError) invalid(error.message, error.code);
      throw error;
    }
  }
  if (
    ref.entity === "tasks" &&
    (payload.projectId !== undefined || payload.sectionId !== undefined)
  ) {
    const placement = { ...previous, ...payload };
    if (
      typeof placement.sectionId === "string" &&
      !(await findProjectSection(
        storage.sql,
        placement.projectId as string | null | undefined,
        placement.sectionId,
      ))
    )
      payload.sectionId = null;
  }
  const row = { ...(tx.action === "UPDATE" ? previous : {}), ...payload };
  keys.forEach((key, index) => {
    row[key] = ref.key[index]!;
  });
  const parsed = CanonicalEntityChangeSchema.safeParse({
    op: "put",
    entity: ref.entity,
    row,
  });
  if (!parsed.success || parsed.data.op !== "put")
    invalid("Invalid canonical entity", "invalid_mutation_row");
  assertCanonicalSize(toSyncModelRow(ref.entity, parsed.data.row));
  if (tx.action === "INSERT" && previous) {
    // Concurrent offline task creates may ensure the same label/relation.
    // Existing authoritative values, including deleted labels, are not replaced.
    if (ref.entity === "labels" || ref.entity === "task_labels")
      return { skipSyncId: BigInt(await getEntitySyncHead(storage.sql)) };
    invalid("Entity already exists", "entity_exists", 409);
  }
  if (
    tx.action === "UPDATE" &&
    Object.entries(payload).every(
      ([field, value]) => previous?.[field] === value,
    )
  )
    return { skipSyncId: BigInt(await getEntitySyncHead(storage.sql)) };
  if (teamActivity && parsed.data.entity === "tasks" && tx.action === "UPDATE" && previous)
    await trackTeamTaskUpdate(teamActivity.updates, previous as TaskSyncRow, parsed.data.row);
  if (teamActivity && parsed.data.entity === "comments" &&
    (tx.action === "INSERT" || teamActivity.comments.has(tx.modelId))) {
    teamActivity.comments.set(tx.modelId, parsed.data.row);
  }
  if (tx.action === "INSERT" && ref.entity === "tasks" && actorUserId && actorUserId !== storage.tenantKey)
    await addTaskParticipant(storage.sql, tx.modelId, actorUserId);
  tx.payload = tx.action === "INSERT" ? parsed.data.row : payload;
}

/** One stable atomic group, one PG transaction, one durable acknowledgement. */
export async function executeEntityMutation(params: {
  storage: PostgresStore;
  request: MutateInput;
  actorUserId?: string;
  teamName?: string;
}) {
  const parsed = SyncMutationRequestSchema.safeParse(params.request);
  if (!parsed.success)
    invalid("Invalid mutation request", "invalid_mutation", 400);
  const request = parsed.data;
  const clientId = request.transactions[0]!.clientId;
  const txIds = request.transactions.map((tx) => tx.clientTxId);
  if (
    request.transactions.some((tx) => tx.clientId !== clientId) ||
    new Set(txIds).size !== txIds.length
  )
    invalid(
      "Atomic groups require one client and unique transaction IDs",
      "invalid_mutation_identity",
      400,
    );
  if ([clientId, request.batchId, ...txIds].some((id) => id.includes("\0")))
    invalid("Invalid mutation identity", "invalid_mutation_identity", 400);
  const payloadHash = await hashRequest(
    request,
    params.actorUserId !== params.storage.tenantKey ? params.actorUserId : undefined,
  );
  try {
    return await params.storage.transaction(async () => {
      const { storage } = params;
      const [generation, receipt] = await Promise.all([
        readOrCreateSyncGeneration(storage.sql),
        first<{
          request_hash: string;
          generation: string;
          operation_ids: string[];
          ack_position: number;
        }>(
          storage.sql,
          "SELECT request_hash, generation, operation_ids, ack_position FROM sync_batch_receipts WHERE client_id = $1 AND batch_id = $2",
          clientId,
          request.batchId,
        ),
      ]);
      if (receipt) {
        if (
          receipt.request_hash !== payloadHash ||
          receipt.generation !== generation
        )
          invalid(
            "Mutation identity already used for a different request",
            "mutation_identity_conflict",
            409,
          );
        // Tenant writes are serialized, but global identity positions can have
        // gaps. Read at most this batch's size before filtering its origins.
        const committed = await storage.sql.exec<{
          entity: string;
          record_id: string;
        }>(
          `SELECT entity, record_id FROM (
             SELECT position, entity, record_id, source_client_id, mutation_id
             FROM sync_entity_changes WHERE position <= $1
             ORDER BY position DESC LIMIT $2
           ) AS recent
           WHERE source_client_id = $3 AND mutation_id = ANY($4::text[])
           ORDER BY position`,
          receipt.ack_position,
          receipt.operation_ids.length,
          clientId,
          receipt.operation_ids,
        );
        const changed = committed.map((row) => {
          const entity = syncModelName(row.entity);
          return SyncEntityRefSchema.parse({
            entity,
            key: keyFromModelId(entity, row.record_id),
          });
        });
        return {
          result: acceptedResult(
            receipt.operation_ids,
            receipt.generation,
            receipt.ack_position,
          ),
          head: receipt.ack_position,
          published: changed.length,
          changed,
          notificationRecipients: [],
        };
      }
      const [collision, taskOwners] = await Promise.all([
        first(
          storage.sql,
          "SELECT batch_id FROM sync_batch_receipts WHERE client_id = $1 AND operation_ids && $2::text[] LIMIT 1",
          clientId,
          txIds,
        ),
        captureTaskRunOwners(
          storage.sql,
          request.transactions
            .filter((tx) => tx.modelName === "tasks")
            .map((tx) => tx.modelId),
        ),
      ]);
      if (collision)
        invalid(
          "Transaction identity already used by another atomic group",
          "mutation_identity_conflict",
          409,
        );
      const { actorUserId, teamName } = params;
      const spaceId = storage.tenantKey;
      const team: TeamTaskContext | undefined = teamName !== undefined && actorUserId && spaceId && spaceId !== actorUserId
        ? { actorId: actorUserId, spaceId, spaceName: teamName, updates: new Map(), comments: new Map() }
        : undefined;
      const { changes } = await applyMutationBatch(
        new TenantSyncStorage(storage),
        createSyncModels(storage),
        request,
        {
          beforeTransaction: (tx) => prepareTransaction(storage, tx, actorUserId, team),
        },
      );
      await stopHandedOffTaskRuns(storage.sql, taskOwners);
      const changed = changes.map((change) => {
        const entity = syncModelName(change.modelName);
        return SyncEntityRefSchema.parse({
          entity,
          key: keyFromModelId(entity, change.modelId),
        });
      });
      const head = await getEntitySyncHead(storage.sql);
      const result = acceptedResult(txIds, generation, head);
      await storage.sql.exec(
        `INSERT INTO sync_batch_receipts (client_id, batch_id, operation_ids, request_hash, generation, ack_position)
        VALUES ($1, $2, $3, $4, $5, $6)`,
        clientId,
        request.batchId,
        txIds,
        payloadHash,
        generation,
        head,
      );
      const notificationRecipients = team
        ? await writeTeamTaskNotifications(storage.sql, team)
        : [];
      return { result, head, published: changed.length, changed, notificationRecipients };
    });
  } catch (error) {
    if (error instanceof EntityStateTooLargeError)
      invalid(error.message, "entity_too_large");
    let cause: unknown = error;
    for (
      let depth = 0;
      depth < 8 && cause && typeof cause === "object";
      depth++
    ) {
      if (
        "code" in cause &&
        ["22P02", "22003", "22021"].includes(String(cause.code))
      )
        invalid(
          "Mutation value cannot be represented by its database column",
          "invalid_mutation_value",
        );
      cause = "cause" in cause ? cause.cause : null;
    }
    throw error;
  }
}
