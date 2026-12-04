import {
  SYNC_PROTOCOL_VERSION,
  SYNC_UPGRADE_REQUIRED_STATUS,
  SyncGenerationSchema,
} from "@liaoran/shared";
import { Hono, type Context } from "hono";
import { PostgresStore } from "../db/postgres";
import { getAuthedUser } from "../lib/auth";
import { broadcastToUser } from "../lib/broadcast";
import { errorMessage, log } from "../lib/log";
import type { RouteEnv } from "../lib/with-auth";
import {
  assertTenantRequestAllowed,
  resolveTenantContext,
  type TenantContext,
} from "../lib/tenant-context";
import { ensureSyncMetadata } from "../sync/metadata";
import {
  executeEntityMutation,
  SyncMutationRequestSchema,
  EntityMutationRejectedError,
  pullEntityChanges,
  syncBootstrap,
} from "../sync/user-data";

export const syncRouter = new Hono<{ Bindings: RouteEnv }>();
const SYNC_MUTATION_BODY_BYTES = 1_000_000;

class SyncMutationTooLargeError extends Error {}

async function readMutationBody(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > SYNC_MUTATION_BODY_BYTES) {
    throw new SyncMutationTooLargeError();
  }
  if (!request.body) throw new Error("sync mutation body is required");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > SYNC_MUTATION_BODY_BYTES) {
        await reader.cancel();
        throw new SyncMutationTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(body));
}

async function withSyncDatabase(
  c: Context<{ Bindings: RouteEnv }>,
  run: (tenantId: string, storage: PostgresStore, context: TenantContext) => Promise<Response>,
): Promise<Response> {
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch {
    return c.json({ error: "auth required" }, 401);
  }
  if (c.req.query("schemaHash") !== SYNC_PROTOCOL_VERSION) {
    return c.json(
      {
        mode: "upgrade_required",
        requiredSchemaVersion: SYNC_PROTOCOL_VERSION,
      },
      SYNC_UPGRADE_REQUIRED_STATUS,
    );
  }
  try {
    const context = await resolveTenantContext(c.env, c.req.raw, user);
    assertTenantRequestAllowed(context, c.req.raw);
    const storage = new PostgresStore(c.env.HYPERDRIVE, context.tenantId);
    await ensureSyncMetadata(storage);
    return await run(context.tenantId, storage, context);
  } catch (error) {
    if (error instanceof EntityMutationRejectedError) {
      return c.json({ error: error.message, code: error.code }, error.status);
    }
    throw error;
  }
}

syncRouter.post("/mutate", (c) =>
  withSyncDatabase(c, async (userId, storage, context) => {
    let body: ReturnType<typeof SyncMutationRequestSchema.parse>;
    try {
      body = SyncMutationRequestSchema.parse(await readMutationBody(c.req.raw));
    } catch (error) {
      const status = error instanceof SyncMutationTooLargeError ? 413 : 400;
      const message =
        status === 413
          ? "sync mutation body exceeds the encoded size limit"
          : errorMessage(error);
      log.warn("sync-mutate", "request rejected", {
        userId,
        status,
        phase: "parse",
        error: message,
      });
      return c.json({ error: message }, status);
    }
    const execution = await executeEntityMutation({
      storage,
      request: body,
      actorUserId: context.actorUserId,
      teamName: context.kind === "organization" ? context.name : undefined,
    });
    if (execution.notificationRecipients.length) {
      c.executionCtx.waitUntil(Promise.all(
        [userId, ...execution.notificationRecipients].map((id) =>
          broadcastToUser(c.env.UserData, id, { type: "notification.changed" }),
        ),
      ));
    }
    const stub = c.env.UserData.get(c.env.UserData.idFromName(userId));
    await stub.afterEntityWrite(
      userId,
      {
        head: execution.head,
        published: execution.published,
        changed: execution.changed,
      },
      true,
    );
    return c.json(execution.result);
  }),
);

syncRouter.get("/deltas", (c) =>
  withSyncDatabase(c, async (userId, storage) => {
    const sinceRaw = c.req.query("after") ?? "0";
    const since = Number(sinceRaw);
    if (!/^\d+$/.test(sinceRaw) || !Number.isSafeInteger(since) || since < 0) {
      return c.json({ error: "invalid since" }, 400);
    }
    const generation = SyncGenerationSchema.safeParse(
      c.req.query("generation"),
    );
    if (!generation.success)
      return c.json({ error: "invalid generation" }, 400);
    const response = await pullEntityChanges({
      storage,
      since,
      generation: generation.data,
    });
    c.executionCtx.waitUntil(
      c.env.UserData.get(
        c.env.UserData.idFromName(userId),
      ).repairActiveUserReminders(userId),
    );
    return c.json(response);
  }),
);

syncRouter.get("/bootstrap", (c) =>
  withSyncDatabase(c, async (userId, storage) => {
    const iterator = syncBootstrap(storage);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await iterator.next();
          if (next.done) controller.close();
          else controller.enqueue(encoder.encode(next.value));
        } catch (error) {
          controller.error(error);
        }
      },
      async cancel() {
        await iterator.return(undefined);
      },
    });
    c.executionCtx.waitUntil(
      c.env.UserData.get(
        c.env.UserData.idFromName(userId),
      ).repairActiveUserReminders(userId),
    );
    return new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }),
);
