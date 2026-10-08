import { taskScheduleTime } from "../task-schedule.ts";
import { deviceTimezone } from "./timezone.ts";
import type {
  Task,
  TaskRecurrence,
  TaskStatus,
  TaskTrigger,
} from "../schemas/index";

export function buildOptimisticTask(
  id: string,
  overrides: {
    title: string;
    status?: TaskStatus;
    description?: string | null;
    priority?: Task["priority"];
    energyLevel?: Task["energyLevel"];
    dueDate?: Date | null;
    time?: string | null;
    timezone?: string | null;
    alarmEnabled?: boolean | null;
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
    time:
      overrides.time === undefined
        ? taskScheduleTime({ dueDate: overrides.dueDate })
        : overrides.time,
    timezone:
      overrides.timezone === undefined ? deviceTimezone() : overrides.timezone,
    startDate: overrides.startDate ?? null,
    alarmEnabled: overrides.alarmEnabled ?? false,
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
