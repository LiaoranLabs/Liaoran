import type { UserData } from "../user-data";

export async function broadcastToUser(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  event: Record<string, unknown>,
): Promise<void> {
  try {
    const stub = ns.get(ns.idFromName(userId));
    await stub.broadcast(event);
  } catch {}
}
