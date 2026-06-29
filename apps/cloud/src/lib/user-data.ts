import {
  ClientSyncOpSchema,
  type ClientSyncOp,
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
