import type { TaskPriority, TaskStatus } from "@liaoran/shared";
import type { TaskPillVariant } from "@liaoran/shared/util/task-pill-variant";

export interface TokenClassNames {
  text: string;
  bg: string;
  border: string;
}

export const TONE_CLASSES = {
  danger: {
    text: "text-danger-foreground",
    bg: "bg-danger",
    border: "border-danger-border",
  },
  warning: {
    text: "text-warning-foreground",
    bg: "bg-warning",
    border: "border-warning-border",
  },
  success: {
    text: "text-success-foreground",
    bg: "bg-success",
    border: "border-success-border",
  },
  info: {
    text: "text-info-foreground",
    bg: "bg-info",
    border: "border-info-border",
  },
  discussion: {
    text: "text-discussion-foreground",
    bg: "bg-discussion",
    border: "border-discussion-border",
  },
  thinking: {
    text: "text-thinking-foreground",
    bg: "bg-thinking",
    border: "border-thinking-border",
  },
  neutral: {
    text: "text-neutral-foreground",
    bg: "bg-neutral",
    border: "border-neutral-border",
  },
} as const satisfies Record<string, TokenClassNames>;

export const PRIORITY_CLASSES = {
  urgent: {
    text: "text-priority-urgent",
    bg: "bg-priority-urgent-bg",
    border: "border-priority-urgent-border",
  },
  high: {
    text: "text-priority-high",
    bg: "bg-priority-high-bg",
    border: "border-priority-high-border",
  },
  medium: {
    text: "text-priority-medium",
    bg: "bg-priority-medium-bg",
    border: "border-priority-medium-border",
  },
  low: {
    text: "text-priority-low",
    bg: "bg-priority-low-bg",
    border: "border-priority-low-border",
  },
} as const satisfies Record<TaskPriority, TokenClassNames>;

export const PRIORITY_DOT_CLASSES = {
  urgent: "bg-priority-urgent",
  high: "bg-priority-high",
  medium: "bg-priority-medium",
  low: "bg-priority-low",
} as const satisfies Record<TaskPriority, string>;

export const ENERGY_CLASSES = {
  high: {
    text: "text-energy-high",
    bg: "bg-energy-high-bg",
    border: "border-warning-border",
  },
  medium: {
    text: "text-energy-medium",
    bg: "bg-energy-medium-bg",
    border: "border-neutral-border",
  },
  low: {
    text: "text-energy-low",
    bg: "bg-energy-low-bg",
    border: "border-neutral-border",
  },
} as const satisfies Record<"high" | "medium" | "low", TokenClassNames>;

export const TASK_STATUS_CLASSES = {
  inbox: {
    text: "text-status-inbox-foreground",
    bg: "bg-status-inbox",
    border: "border-status-inbox-border",
  },
  next: {
    text: "text-status-next-foreground",
    bg: "bg-status-next",
    border: "border-status-next-border",
  },
  scheduled: {
    text: "text-status-scheduled-foreground",
    bg: "bg-status-scheduled",
    border: "border-status-scheduled-border",
  },
  waiting: {
    text: "text-status-waiting-foreground",
    bg: "bg-status-waiting",
    border: "border-status-waiting-border",
  },
  in_progress: {
    text: "text-status-in-progress-foreground",
    bg: "bg-status-in-progress",
    border: "border-status-in-progress-border",
  },
  blocked: {
    text: "text-status-blocked-foreground",
    bg: "bg-status-blocked",
    border: "border-status-blocked-border",
  },
  someday: {
    text: "text-status-someday-foreground",
    bg: "bg-status-someday",
    border: "border-status-someday-border",
  },
  reference: {
    text: "text-status-reference-foreground",
    bg: "bg-status-reference",
    border: "border-status-reference-border",
  },
  done: {
    text: "text-status-done-foreground",
    bg: "bg-status-done",
    border: "border-status-done-border",
  },
  archived: {
    text: "text-status-archived-foreground",
    bg: "bg-status-archived",
    border: "border-status-archived-border",
  },
} as const satisfies Record<TaskStatus | "scheduled", TokenClassNames>;

export const VARIANT_CLASSES = {
  inbox: TASK_STATUS_CLASSES.inbox,
  next: TASK_STATUS_CLASSES.next,
  scheduled: TASK_STATUS_CLASSES.scheduled,
  in_progress: TASK_STATUS_CLASSES.in_progress,
  waiting: TASK_STATUS_CLASSES.waiting,
  blocked: TASK_STATUS_CLASSES.blocked,
  someday: TASK_STATUS_CLASSES.someday,
  reference: TASK_STATUS_CLASSES.reference,
  done: TASK_STATUS_CLASSES.done,
  archived: TASK_STATUS_CLASSES.archived,
} as const satisfies Record<TaskPillVariant, TokenClassNames>;
