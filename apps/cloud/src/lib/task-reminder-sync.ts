import type { UserRoom } from "../user-room";
import { postToUserRoom } from "./broadcast";
import { toIsoOrNull } from "./dates";

type ReminderTask = {
  id: string;
  title: string;
  status: string;
  dueDate?: Date | string | null;
  reviewAt?: Date | string | null;
};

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
