import type { UserRoom } from "../user-room";

type ReminderTask = {
  id: string;
  title: string;
  status: string;
  dueDate?: Date | string | null;
  reviewAt?: Date | string | null;
};

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

// Best-effort POST to the user's UserRoom DO. Reminder alarms are derived
// from task rows, so a missed sync must never block the task mutation
// response — failures are swallowed.
async function postToUserRoom(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  path: string,
  body: unknown,
): Promise<void> {
  try {
    const stub = ns.get(ns.idFromName(userId));
    await stub.fetch(
      new Request(`http://room${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  } catch {
    // best-effort; see note above.
  }
}

export async function reconcileTaskReminder(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  task: ReminderTask,
): Promise<void> {
  await postToUserRoom(ns, userId, "/reminders/reconcile-task", {
    userId,
    task: {
      id: task.id,
      title: task.title,
      status: task.status,
      dueDate: toIsoOrNull(task.dueDate),
      reviewAt: toIsoOrNull(task.reviewAt),
    },
  });
}

export async function deleteTaskReminder(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  taskId: string,
): Promise<void> {
  await postToUserRoom(ns, userId, "/reminders/delete-task", { userId, taskId });
}
