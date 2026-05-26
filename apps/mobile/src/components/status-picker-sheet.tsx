import type { Task, TaskStatus } from "@liaoran/shared";
import {
  buildMarkDonePatch,
  type TaskPillVariant,
} from "@liaoran/shared/util/task-pill-variant";
import {
  Archive,
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Moon,
  Pause,
  Play,
  Sparkles,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react-native";
import { FlatList, Pressable, Text, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
import { TASK_STATUS_CLASSES } from "../styles/themes/classes";

interface StatusOption {
  status: TaskStatus;
  labelKey: TranslationKey;
  icon: LucideIcon;
}

const STATUS_OPTIONS: StatusOption[] = [
  { status: "inbox", labelKey: "task.status.inbox", icon: Circle },
  { status: "next", labelKey: "task.status.next", icon: Play },
  { status: "waiting", labelKey: "task.status.waiting", icon: Pause },
  { status: "someday", labelKey: "task.status.someday", icon: Moon },
  { status: "reference", labelKey: "task.status.reference", icon: BookOpen },
  { status: "done", labelKey: "task.status.done", icon: CheckCircle2 },
  { status: "archived", labelKey: "task.status.archived", icon: Archive },
];

interface VariantDisplay {
  labelKey: TranslationKey;
  icon: LucideIcon;
  textClassName: string;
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
  in_progress: Sparkles,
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
  return {
    labelKey: VARIANT_LABEL_KEYS[variant],
    icon: VARIANT_ICON[variant],
    textClassName: TASK_STATUS_CLASSES[VARIANT_STATUS_CLASS[variant]].text,
  };
}

/**
 * Build the cascade patch for changing a task to `next`. Mirrors web's
 * task-state-row.tsx handlers — picking a status clears the fields
 * that no longer apply to it (e.g. blockerReason when leaving waiting,
 * reviewAt when leaving someday, completedAt when reopening).
 */
export function buildStatusPatch(
  task: Task,
  next: TaskStatus,
): Partial<Task> {
  switch (next) {
    case "done":
      return buildMarkDonePatch(task);
    case "inbox":
      return {
        status: "inbox",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      };
    case "next":
      return {
        status: "next",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      };
    case "in_progress":
      return {
        status: "in_progress",
        completedAt: null,
      };
    case "waiting":
      return {
        status: "waiting",
        reviewAt: null,
        completedAt: null,
      };
    case "blocked":
      return {
        status: "blocked",
        reviewAt: null,
        completedAt: null,
      };
    case "someday":
      return {
        status: "someday",
        dueDate: null,
        recurrence: null,
        blockerReason: null,
        completedAt: null,
      };
    case "reference":
      return {
        status: "reference",
        blockerReason: null,
        reviewAt: null,
        completedAt: null,
      };
    case "archived":
      return { status: "archived" };
  }
}

interface StatusPickerSheetProps {
  open: boolean;
  value: TaskStatus;
  onSelect: (next: TaskStatus) => void;
  onClose: () => void;
}

export function StatusPickerSheet({
  open,
  value,
  onSelect,
  onClose,
}: StatusPickerSheetProps) {
  const { t } = useI18n();

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.75}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("task.detail.status")}
        </Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={STATUS_OPTIONS}
        keyExtractor={(s) => s.status}
        renderItem={({ item }) => {
          const isSelected = value === item.status;
          const tokenClasses = TASK_STATUS_CLASSES[item.status];
          return (
            <Pressable
              onPress={() => {
                if (!isSelected) onSelect(item.status);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <UiIcon as={item.icon} className={tokenClasses.text} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {t(item.labelKey)}
              </Text>
              {isSelected && <UiIcon as={Check} className="text-primary" size={18}  />}
            </Pressable>
          );
        }}
        ItemSeparatorComponent={() => (
          <View className="h-px bg-border mx-4" />
        )}
      />
    </BottomSheet>
  );
}
