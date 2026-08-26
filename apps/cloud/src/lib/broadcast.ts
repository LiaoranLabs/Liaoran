import type { UserData } from "../user-data";





export async function postToUserData(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  path: string,
  body: unknown,
): Promise<void> {
  try {
    const stub = ns.get(ns.idFromName(userId));
    await stub.fetch(
      new Request(`http://user-data${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  } catch {

  }
}





export async function broadcastToUser(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  event: Record<string, unknown>,
): Promise<void> {
  await postToUserData(ns, userId, "/broadcast", event);
}
