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
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function reconcileTaskReminder(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  task: ReminderTask,
): Promise<void> {
  try {
    const stub = ns.get(ns.idFromName(userId));
    await stub.fetch(
      new Request("http://room/reminders/reconcile-task", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId,
          task: {
            id: task.id,
            title: task.title,
            status: task.status,
            dueDate: toIsoOrNull(task.dueDate),
            reviewAt: toIsoOrNull(task.reviewAt),
          },
        }),
      }),
    );
  } catch {
    // Reminder alarms are derived from task rows; a missed sync should
    // not block the task mutation response.
  }
}

export async function deleteTaskReminder(
  ns: DurableObjectNamespace<UserRoom>,
  userId: string,
  taskId: string,
): Promise<void> {
  try {
    const stub = ns.get(ns.idFromName(userId));
    await stub.fetch(
      new Request("http://room/reminders/delete-task", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId, taskId }),
      }),
    );
  } catch {
    // best-effort; never block task API mutations on reminder cleanup
  }
}
