import type { AgentRunSummary } from "@liaoran/shared";

interface Step {
  type: string;
  toolName?: string;
  args?: Record<string, unknown>;
}

const TASK_UPDATE_FIELDS = [
  "status",
  "description",
  "priority",
  "isFocusedToday",
  "dueDate",
  "contexts",
  "projectId",
  "sectionId",
  "blockerReason",
  "assigneeId",
] as const;

interface TouchedTaskAccumulator {
  fields: Set<string>;
  assigneeChanged: boolean;
  assignedTo: string | null;
}

/**
 * Walk a run's step log and build the AgentRunSummary written to
 * agent_tasks.runSummary at terminal state.
 *
 * Pure function. Step shape matches what the run-driver passes to the
 * on_session_end hook (subset of AgentStepLog).
 */
export function buildAgentRunSummary(
  steps: Step[],
  agentNameById: Map<string, string>,
): AgentRunSummary {
  const touchedMap = new Map<string, TouchedTaskAccumulator>();
  const comments: Array<{ taskId: string; preview: string }> = [];

  for (const step of steps) {
    if (step.type !== "tool_call" || !step.args) continue;
    const args = step.args as Record<string, unknown>;
    const taskId = typeof args.taskId === "string" ? args.taskId : null;
    if (!taskId) continue;

    if (step.toolName === "task_update") {
      const entry = touchedMap.get(taskId) ?? {
        fields: new Set<string>(),
        assigneeChanged: false,
        assignedTo: null,
      };
      for (const field of TASK_UPDATE_FIELDS) {
        if (field in args) entry.fields.add(field);
      }
      if ("assigneeId" in args) {
        entry.assigneeChanged = true;
        const newAssignee = args.assigneeId;
        if (typeof newAssignee === "string") {
          entry.assignedTo = agentNameById.get(newAssignee) ?? null;
        } else {
          entry.assignedTo = null;
        }
      }
      touchedMap.set(taskId, entry);
    } else if (step.toolName === "task_comment") {
      const body = typeof args.body === "string" ? args.body : "";
      comments.push({ taskId, preview: body.slice(0, 100) });
    }
  }

  return {
    touchedTasks: Array.from(touchedMap.entries()).map(([taskId, entry]) => ({
      taskId,
      fields: Array.from(entry.fields),
      assigneeChanged: entry.assigneeChanged,
      assignedTo: entry.assignedTo,
    })),
    comments,
    completedAt: new Date().toISOString() as unknown as Date,
  };
}
