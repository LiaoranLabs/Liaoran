import type {
  Task,
  TaskRecurrence,
  TaskStatus,
  TaskTrigger,
} from "../schemas/index";

/**
 * Build a fully-shaped Task for local-first insert. Server-derived fields
 * (createdAt/updatedAt timestamps, server-side defaults) are reconciled
 * when the next ordered sync pull applies newer SQL ops.
 */
export function buildOptimisticTask(
  id: string,
  overrides: {
    title: string;
    status?: TaskStatus;
    description?: string | null;
    priority?: Task["priority"];
    energyLevel?: Task["energyLevel"];
    dueDate?: Date | null;
    startDate?: Date | null;
    contexts?: string[] | null;
    projectId?: string | null;
    sectionId?: string | null;
    assigneeId?: string | null;
    orderNums?: Record<string, number> | null;
    recurrence?: TaskRecurrence | null;
    trigger?: TaskTrigger | null;
  },
): Task {
  const now = new Date();
  return {
    id,
    title: overrides.title,
    status: overrides.status ?? "inbox",
    kind: "user",
    description: overrides.description ?? null,
    priority: overrides.priority ?? null,
    energyLevel: overrides.energyLevel ?? null,
    isFocusedToday: false,
    dueDate: overrides.dueDate ?? null,
    startDate: overrides.startDate ?? null,
    reviewAt: null,
    completedAt: null,
    recurrence: overrides.recurrence ?? null,
    trigger: overrides.trigger ?? null,
    attachments: null,
    checklist: null,
    projectId: overrides.projectId ?? null,
    sectionId: overrides.sectionId ?? null,
    parentTaskId: null,
    assigneeId: overrides.assigneeId ?? null,
    agentLastRunId: null,
    agentLastTouchedAt: null,
    agentReviewedAt: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNums: overrides.orderNums ?? null,
    createdAt: now,
    updatedAt: now,
    labels: [],
  };
}
