import type { UserOpLog } from "../user-oplog";
import { postToUserOpLog } from "./broadcast";
import { toIsoOrNull } from "./dates";

type ReminderTask = {
  id: string;
  title: string;
  status: string;
  dueDate?: Date | string | null;
  reviewAt?: Date | string | null;
};

export async function reconcileTaskReminder(
  ns: DurableObjectNamespace<UserOpLog>,
  userId: string,
  task: ReminderTask,
): Promise<void> {
  await postToUserOpLog(ns, userId, "/reminders/reconcile-task", {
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
  ns: DurableObjectNamespace<UserOpLog>,
  userId: string,
  taskId: string,
): Promise<void> {
  await postToUserOpLog(ns, userId, "/reminders/delete-task", { userId, taskId });
}
