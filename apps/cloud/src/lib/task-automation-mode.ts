import { deriveStableEntityId } from "./stable-entity-id";
import { getTaskEventTrigger } from "@liaoran/shared/task-events";

const WORK_LOOP_TASK_SEED = "onboarding-work-loop";
const workLoopTaskIds = new Map<string, Promise<string>>();
export function workLoopTaskId(agentId: string): Promise<string> {
  let id = workLoopTaskIds.get(agentId);
  if (!id) {
    id = deriveStableEntityId(WORK_LOOP_TASK_SEED, agentId);
    workLoopTaskIds.set(agentId, id);
  }
  return id;
}

export async function isWorkLoopTask(task: {
  id?: unknown;
  assigneeId?: unknown;
}): Promise<boolean> {
  if (typeof task.id !== "string" || typeof task.assigneeId !== "string")
    return false;
  return task.id === (await workLoopTaskId(task.assigneeId));
}

export async function isQuietTaskAssistant(task: {
  id?: string | null;
  assigneeId?: string | null;
  recurrence?: unknown;
  trigger?: unknown;
}): Promise<boolean> {
  return (
    !!getTaskEventTrigger(task.trigger) ||
    (task.recurrence != null && isWorkLoopTask(task))
  );
}

export async function shouldUseQuietTaskAssistantLifecycle(
  task: Parameters<typeof isQuietTaskAssistant>[0],
  options: {
    triggerCommentId?: string | null;
    resumeAgentTaskId?: string | null;
  } = {},
): Promise<boolean> {
  if (options.triggerCommentId || options.resumeAgentTaskId) return false;
  return isQuietTaskAssistant(task);
}
