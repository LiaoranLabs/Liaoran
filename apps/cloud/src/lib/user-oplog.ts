import {
  ClientSyncOpSchema,
  type ClientSyncOp,
  SyncPushResponseSchema,
  type SyncPushResult,
} from "@liaoran/shared";
import type { UserOpLog } from "../user-oplog";

export async function submitUserOp<Result = unknown>(
  ns: DurableObjectNamespace<UserOpLog>,
  userId: string,
  input: ClientSyncOp,
): Promise<SyncPushResult & { result: Result }> {
  const op = ClientSyncOpSchema.parse(input);
  const stub = ns.get(ns.idFromName(userId));
  const res = await stub.fetch(
    new Request("http://user-oplog/sync/push", {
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
    throw new Error(`UserOpLog sync push failed (${res.status}): ${text}`);
  }

  const body = SyncPushResponseSchema.parse(await res.json());
  const first = body.results[0];
  if (!first) {
    throw new Error("UserOpLog sync push returned no result");
  }
  return first as SyncPushResult & { result: Result };
}
