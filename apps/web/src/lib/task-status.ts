import type { TaskStatus } from "@liaoran/shared";
import {
  LoaderCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  Circle,
  Moon,
  Pause,
  Play,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { TranslationKey } from "@/locales/schema";

export const TASK_STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  in_progress: "task.status.in_progress",
  waiting: "task.status.waiting",
  blocked: "task.status.blocked",
  someday: "task.status.someday",
  reference: "task.status.reference",
  done: "task.status.done",
  archived: "task.status.archived",
};

// Shared status chip tones. Keep these muted: status is important metadata,
// but the task title should stay the primary scan target.
export const TASK_STATUS_CHIP_TONE: Record<TaskStatus, string> = {
  inbox: "border-status-inbox-border bg-status-inbox text-status-inbox-foreground",
  next: "border-status-next-border bg-status-next text-status-next-foreground",
  in_progress:
    "border-status-in-progress-border bg-status-in-progress text-status-in-progress-foreground",
  waiting:
    "border-status-waiting-border bg-status-waiting text-status-waiting-foreground",
  blocked:
    "border-status-blocked-border bg-status-blocked text-status-blocked-foreground",
  someday:
    "border-status-someday-border bg-status-someday text-status-someday-foreground",
  reference:
    "border-status-reference-border bg-status-reference text-status-reference-foreground",
  done: "border-status-done-border bg-status-done text-status-done-foreground",
  archived:
    "border-status-archived-border bg-status-archived text-status-archived-foreground",
};

export const TASK_STATUS_ICON: Record<TaskStatus, LucideIcon> = {
  inbox: Circle,
  next: Play,
  in_progress: LoaderCircle,
  waiting: Pause,
  blocked: XCircle,
  someday: Moon,
  reference: BookOpen,
  done: CheckCircle2,
  archived: Archive,
};
