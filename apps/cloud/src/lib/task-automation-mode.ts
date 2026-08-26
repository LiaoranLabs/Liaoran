import { deriveStableEntityId } from "./stable-entity-id";

export const TASK_ASSISTANT_MODE_MARKER =
  "<!-- liaoran:automation-mode=task-assistant -->";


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


export function isQuietScheduledAutomation(task: {
  description?: string | null;
  recurrence?: unknown;
}): boolean {
  if (task.recurrence == null) return false;
  return task.description?.includes(TASK_ASSISTANT_MODE_MARKER) ?? false;
}


export async function isQuietTaskAssistant(task: {
  id?: string | null;
  assigneeId?: string | null;
  description?: string | null;
  recurrence?: unknown;
}): Promise<boolean> {
  if (isQuietScheduledAutomation(task)) return true;
  if (task.recurrence == null || !task.id || !task.assigneeId) return false;
  return task.id === (await workLoopTaskId(task.assigneeId));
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
