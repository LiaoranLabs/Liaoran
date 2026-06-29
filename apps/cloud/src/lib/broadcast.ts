import type { UserData } from "../user-data";

// Best-effort POST of a JSON body to the user's UserData DO. Failures are
// swallowed so a missed delivery never blocks the API mutation that
// triggered it — the DO is derived state (broadcasts, reminder alarms)
// that reconciles on the next user action.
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
    // best-effort; see note above.
  }
}

// Push a JSON-encoded event to all WebSockets the user has open
// against their UserData DO. Best-effort UX (apps/web's React Query cache
// invalidates on each event); a missed broadcast just means a query stays
// cached until the next user action.
export async function broadcastToUser(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  event: Record<string, unknown>,
): Promise<void> {
  await postToUserData(ns, userId, "/broadcast", event);
}

/** Wrap `broadcastToUser` for the very common `{type:"task.updated", task}`
 *  event. No-ops when `task` is null (the route handler typically passes
 *  the result of a getTask lookup that might 404). */
export async function broadcastTaskUpdated(
  ns: DurableObjectNamespace<UserData>,
  userId: string,
  task: unknown,
): Promise<void> {
  if (!task) return;
  await broadcastToUser(ns, userId, { type: "task.updated", task });
}
