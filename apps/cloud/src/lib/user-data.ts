import {
  ClientSyncOpSchema,
  type ClientSyncOp,
  type SqlParam,
  SyncPushResponseSchema,
  type SyncPushResult,
} from "@liaoran/shared";
import type { UserData } from "../user-data";

export async function submitUserOp<Result = unknown>(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  input: ClientSyncOp,
): Promise<SyncPushResult & { result: Result }> {
  const op = ClientSyncOpSchema.parse(input);
  const stub = ns.get(ns.idFromName(userId));
  const res = await stub.fetch(
    new Request("http://user-data/sync/push", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-liaoran-user-id": userId,
      },
      body: JSON.stringify({ ops: [op] }),
    }),
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`UserData sync push failed (${res.status}): ${text}`);
  }

  const body = SyncPushResponseSchema.parse(await res.json());
  const first = body.results[0];
  if (!first) {
    throw new Error("UserData sync push returned no result");
  }
  return first as SyncPushResult & { result: Result };
}

export async function submitCloudSql<Result = { rows?: unknown[][] }>(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  sql: string,
  params: SqlParam[],
): Promise<Result> {
  const stub = ns.get(ns.idFromName(userId));
  const res = await stub.fetch(
    new Request("http://user-data/sync/cloud-sql", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-liaoran-user-id": userId,
      },
      body: JSON.stringify({ sql, params }),
    }),
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`UserData cloud SQL failed (${res.status}): ${text}`);
  }

  const body = (await res.json()) as { result?: Result };
  if (!body.result) {
    throw new Error("UserData cloud SQL returned no result");
  }
  return body.result;
}
