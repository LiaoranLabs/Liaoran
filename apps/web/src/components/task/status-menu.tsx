import type { TaskStatus } from "@liaoran/shared";
import { Check } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n";
import type { TranslationKey } from "@/locales/schema";
import {
  TASK_STATUS_CHIP_TONE,
  TASK_STATUS_ICON,
  TASK_STATUS_LABEL_KEYS,
} from "@/lib/task-status";

const TASK_STATUS_MENU_OPTIONS: TaskStatus[] = [
  "inbox",
  "next",
  "in_progress",
  "waiting",
  "someday",
  "reference",
  "done",
  "archived",
];

// Menu items read as imperative verbs ("Archive") rather than the state
// nouns the badges use ("Archived"). English happens to collide for "done",
// but zh-CN does not (完成 vs 已完成), so both overrides are kept.
const TASK_STATUS_MENU_LABEL_KEYS: Partial<Record<TaskStatus, TranslationKey>> = {
  done: "task.statusMenu.done",
  archived: "task.statusMenu.archived",
};

function StatusOptionIcon({ status }: { status: TaskStatus }) {
  const Icon = TASK_STATUS_ICON[status];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex size-5 shrink-0 items-center justify-center rounded border ${TASK_STATUS_CHIP_TONE[status]}`}
    >
      <Icon className="size-3" />
    </span>
  );
}

export function TaskStatusMenuItems({
  onSelect,
  status,
}: {
  onSelect: (status: TaskStatus) => void;
  status: TaskStatus;
}) {
  const { t } = useI18n();

  return (
    <>
      {TASK_STATUS_MENU_OPTIONS.map((nextStatus) => {
        const nextLabelKey =
          TASK_STATUS_MENU_LABEL_KEYS[nextStatus] ??
          TASK_STATUS_LABEL_KEYS[nextStatus];
        const selected = nextStatus === status;
        return (
          <DropdownMenuItem
            key={nextStatus}
            onClick={() => {
              if (!selected) onSelect(nextStatus);
            }}
          >
            <StatusOptionIcon status={nextStatus} />
            <span>{t(nextLabelKey)}</span>
            {selected && <Check className="ml-auto size-3.5" />}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}
