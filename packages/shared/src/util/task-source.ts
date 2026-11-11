import { z } from "zod";
import type { HttpClient } from "../http/types.ts";
import { updateLocalTask } from "../local-db/actions.ts";
import type { LocalFirstClient } from "../local-db/client.ts";
import { TaskSchema } from "../schemas/index.ts";

export const TaskSourceContentSchema = TaskSchema.pick({
  title: true,
  description: true,
  checklist: true,
})
  .required()
  .extend(
    TaskSchema.pick({
      trigger: true,
      dueDate: true,
      time: true,
      timezone: true,
      recurrence: true,
    }).shape,
  );

export type TaskSourceContent = z.infer<typeof TaskSourceContentSchema>;

const TaskSourceResponseSchema = z.object({
  source: TaskSourceContentSchema.nullable(),
});

export async function fetchTaskSource(
  api: Pick<HttpClient, "get">,
  taskId: string,
  signal?: AbortSignal,
) {
  return TaskSourceResponseSchema.parse(
    await api.get(`/tasks/${encodeURIComponent(taskId)}/source`, signal),
  );
}

export async function syncTaskFromSource(
  client: LocalFirstClient,
  api: Pick<HttpClient, "get">,
  taskId: string,
) {
  // Fetch on each action so an open task picks up newly deployed source content.
  const { source } = await fetchTaskSource(api, taskId);
  if (!source) throw new Error("Task source is unavailable");
  return updateLocalTask(client, taskId, source);
}
