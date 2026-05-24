import type { Task, TaskRecurrence, TaskStatus } from "../schemas/index";

/**
 * Build a fully-shaped Task for optimistic insert. Server-derived fields
 * (createdAt/updatedAt timestamps, server-side defaults) are replaced by
 * the canonical row when the collection's auto-refetch lands after the
 * POST handler resolves.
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
    orderNum?: number | null;
    orderNums?: Record<string, number> | null;
    recurrence?: TaskRecurrence | null;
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
    contexts: overrides.contexts ?? null,
    recurrence: overrides.recurrence ?? null,
    attachments: null,
    checklist: null,
    projectId: overrides.projectId ?? null,
    sectionId: overrides.sectionId ?? null,
    parentTaskId: null,
    assigneeId: null,
    clarifyLastRunId: null,
    clarifyLastTouchedAt: null,
    clarifyReviewedAt: null,
    blockerReason: null,
    blockedBy: null,
    blocks: null,
    orderNum: overrides.orderNum ?? null,
    orderNums: overrides.orderNums ?? null,
    createdAt: now,
    updatedAt: now,
    labels: [],
  };
}
