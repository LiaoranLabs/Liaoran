import type { TaskPillVariant } from "@liaoran/shared/util/task-pill-variant";
import {
  LoaderCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Moon,
  Pause,
  Play,
  XCircle,
  type LucideIcon,
} from "lucide-react-native";
import type { TranslationKey } from "../locales";
import {
  TASK_STATUS_CLASSES,
  TASK_STATUS_HALO_CLASSES,
} from "../styles/themes/classes";

interface VariantDisplay {
  labelKey: TranslationKey;
  icon: LucideIcon;
  textClassName: string;
  surfaceClassName: string;
  haloClassName: string;
}

const VARIANT_LABEL_KEYS: Record<TaskPillVariant, TranslationKey> = {
  inbox: "task.detail.state.inbox",
  next: "task.detail.state.next",
  scheduled: "task.detail.state.scheduled",
  in_progress: "task.status.in_progress",
  waiting: "task.detail.state.waiting",
  blocked: "task.status.blocked",
  someday: "task.detail.state.someday",
  reference: "task.detail.state.reference",
  done: "task.detail.state.done",
  archived: "task.detail.state.archived",
};

const VARIANT_ICON: Record<TaskPillVariant, LucideIcon> = {
  inbox: Circle,
  next: Play,
  scheduled: Clock,
  in_progress: LoaderCircle,
  waiting: Pause,
  blocked: XCircle,
  someday: Moon,
  reference: BookOpen,
  done: CheckCircle2,
  archived: Archive,
};

type StatusClassKey = keyof typeof TASK_STATUS_CLASSES;

const VARIANT_STATUS_CLASS: Record<TaskPillVariant, StatusClassKey> = {
  inbox: "inbox",
  next: "next",
  scheduled: "scheduled",
  in_progress: "in_progress",
  waiting: "waiting",
  blocked: "blocked",
  someday: "someday",
  reference: "reference",
  done: "done",
  archived: "archived",
};

export function getVariantDisplay(variant: TaskPillVariant): VariantDisplay {
  const status = VARIANT_STATUS_CLASS[variant];
  return {
    labelKey: VARIANT_LABEL_KEYS[variant],
    icon: VARIANT_ICON[variant],
    textClassName: TASK_STATUS_CLASSES[status].text,
    surfaceClassName: `${TASK_STATUS_CLASSES[status].bg} ${TASK_STATUS_CLASSES[status].border}`,
    haloClassName: TASK_STATUS_HALO_CLASSES[status],
  };
}
