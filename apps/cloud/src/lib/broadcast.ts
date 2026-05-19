import type { UserRoom } from "../user-room";

// Push a JSON-encoded event to all WebSockets the user has open
// against their UserRoom DO. Failures are non-fatal — broadcasts are
// best-effort UX (apps/web's React Query cache invalidates on each
// event); a missed broadcast just means a query stays cached until
// the next user action.
export async function broadcastToUser(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  event: Record<string, unknown>,
): Promise<void> {
  try {
    const id = ns.idFromName(userId);
    const stub = ns.get(id);
    await stub.fetch(
      new Request("http://room/broadcast", {
        method: "POST",
        body: JSON.stringify(event),
      }),
    );
  } catch {
    // best-effort; don't block the API mutation on broadcast failure
  }
}

/** Wrap `broadcastToUser` for the very common `{type:"task.updated", task}`
 *  event. No-ops when `task` is null (the route handler typically passes
 *  the result of a getTask lookup that might 404). */
export async function broadcastTaskUpdated(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  task: unknown,
): Promise<void> {
  if (!task) return;
  await broadcastToUser(ns, userId, { type: "task.updated", task });
}
