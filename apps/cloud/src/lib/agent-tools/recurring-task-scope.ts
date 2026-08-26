import type { ToolDeps } from "./types";

export function isOutsideRecurringTaskScope(
  deps: ToolDeps,
  taskId: string,
  recurrence: unknown,
): boolean {
  return (
    deps.recurringTaskScopeId != null &&
    taskId !== deps.recurringTaskScopeId &&
    recurrence != null
  );
}

export const RECURRING_TASK_SCOPE_ERROR =
  "A recurring task run cannot modify or execute another recurring task.";
