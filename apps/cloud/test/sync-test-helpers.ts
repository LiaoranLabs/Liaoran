import {
  SYNC_ENTITY_ROW_SCHEMAS,
  modelIdFromKey,
  toSyncModelRow,
  type SyncEntityName,
  SYNC_PROTOCOL_VERSION,
} from "@liaoran/shared";
import type {
  DeltaPacket,
  MutateInput,
  TransactionInput,
} from "@liaoran/sync/server";
import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { Hono } from "hono";
import { expect } from "vitest";
import { readOrCreateSyncGeneration } from "../src/sync/state";
import type { SyncMutationResult } from "../src/sync/mutate";
import { tenantStore } from "./postgres-helpers";
import { signAccessToken } from "../src/lib/access-token";
import { syncRouter } from "../src/routes/sync";

export async function fetchSync(
  userId: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/api/sync", syncRouter);
  const token = await signAccessToken(env, { userId, sessionId: "sync-test" });
  const url = new URL(`http://api.test/api/sync/${path}`);
  if (!url.searchParams.has("schemaHash"))
    url.searchParams.set("schemaHash", SYNC_PROTOCOL_VERSION);
  const headers = new Headers(init?.headers);
  if (!headers.has("authorization"))
    headers.set("authorization", `Bearer ${token}`);
  if (!headers.has("content-type"))
    headers.set("content-type", "application/json");
  const ctx = createExecutionContext();
  const response = await app.fetch(
    new Request(url, { ...init, headers }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

export const NOW = "2026-09-01T00:00:00.000Z";
export function project(id: string, overrides: Record<string, unknown> = {}) {
  return SYNC_ENTITY_ROW_SCHEMAS.projects.parse({
    id,
    name: "Project",
    status: "active",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}
export function task(id: string, overrides: Record<string, unknown> = {}) {
  return SYNC_ENTITY_ROW_SCHEMAS.tasks.parse({
    id,
    title: "Task",
    status: "inbox",
    kind: "user",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
}
export type Mutation = Omit<TransactionInput, "clientId" | "clientTxId"> & {
  clientTxId?: string;
};
export function insert(
  modelName: SyncEntityName,
  row: Record<string, unknown>,
): Mutation {
  const data = toSyncModelRow(modelName, row as never);
  return { modelName, modelId: data.id, action: "INSERT", payload: data };
}
export function update(
  modelName: SyncEntityName,
  modelId: string,
  payload: Record<string, unknown>,
): Mutation {
  return { modelName, modelId, action: "UPDATE", payload };
}
export function remove(modelName: SyncEntityName, key: string[]): Mutation {
  return {
    modelName,
    modelId: modelIdFromKey(modelName, key),
    action: "DELETE",
    payload: {},
  };
}
export function fixture(userId = crypto.randomUUID()) {
  const clientId = crypto.randomUUID();
  const stub = env.UserData.get(env.UserData.idFromName(userId));
  const fetch = (path: string, init?: RequestInit) =>
    fetchSync(userId, path, init);
  const request = (
    mutations: Mutation[],
    batchId = crypto.randomUUID(),
  ): MutateInput => ({
    batchId,
    transactions: mutations.map((tx, index) => ({
      ...tx,
      clientId,
      clientTxId: tx.clientTxId ?? `${batchId}:${index}`,
    })),
  });
  const send = (input: MutateInput) =>
    fetch("mutate", { method: "POST", body: JSON.stringify(input) });
  const mutate = (mutations: Mutation[], batchId?: string) =>
    send(request(mutations, batchId));
  const accepted = async (mutations: Mutation[], batchId?: string) => {
    const response = await mutate(mutations, batchId);
    if (response.status !== 200)
      throw new Error(
        `Mutation failed ${response.status}: ${await response.text()}`,
      );
    return await response.json<SyncMutationResult>();
  };
  const deltas = async (after = "0", generation?: string) => {
    const active =
      generation ?? (await readOrCreateSyncGeneration(tenantStore(userId).sql));
    const response = await fetch(`deltas?after=${after}&generation=${active}`);
    expect(response.status).toBe(200);
    return await response.json<DeltaPacket & { generation: string }>();
  };
  const bootstrap = async () => {
    const response = await fetch("bootstrap");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/x-ndjson",
    );
    const lines = (await response.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, any>);
    expect(lines.at(-1)?.type).toBe("end");
    return {
      metadata: lines[0]!._metadata_ as {
        lastSyncId: string;
        generation: string;
        schemaHash: string;
      },
      rows: lines.slice(1, -1),
      end: lines.at(-1)!,
    };
  };
  return {
    userId,
    clientId,
    stub,
    fetch,
    request,
    send,
    mutate,
    accepted,
    deltas,
    bootstrap,
  };
}
