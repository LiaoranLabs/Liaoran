import { deriveStableEntityId } from "./stable-entity-id";

export const TASK_ASSISTANT_MODE_MARKER =
  "<!-- liaoran:automation-mode=task-assistant -->";

/** The ONE seed for the built-in work-loop task's stable identity —
 * shared with seedOnboardingTasks so a rename can't split seeder and
 * detector. Memoized: the id is a pure function of the agent and gets
 * re-checked on every scheduled dispatch. */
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

/** Built-in recurring coordinator tasks opt into quiet lifecycle rules.
 * Ordinary recurring tasks keep their normal visible result/comments. */
export function isQuietScheduledAutomation(task: {
  description?: string | null;
  recurrence?: unknown;
}): boolean {
  if (task.recurrence == null) return false;
  return task.description?.includes(TASK_ASSISTANT_MODE_MARKER) ?? false;
}

/** Resolve the built-in assistant's quiet lifecycle from either its marker or
 * stable business identity. The ID fallback survives an edited description
 * without making imported/copied recurring tasks silently inherit the mode. */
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

/** Run Now keeps the built-in coordinator quiet. A comment-triggered or
 * parked-run continuation is interactive and must remain visible. */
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
