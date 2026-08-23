export const TASK_ASSISTANT_MODE_MARKER =
  "<!-- liaoran:automation-mode=task-assistant -->";

/** Built-in recurring coordinator tasks opt into quiet lifecycle rules.
 * Ordinary recurring tasks keep their normal visible result/comments. */
export function isQuietScheduledAutomation(task: {
  description?: string | null;
  recurrence?: unknown;
}): boolean {
  if (task.recurrence == null) return false;
  return task.description?.includes(TASK_ASSISTANT_MODE_MARKER) ?? false;
}
