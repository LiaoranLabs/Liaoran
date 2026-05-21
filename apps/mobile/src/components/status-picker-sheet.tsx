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
  Clock,
  Inbox,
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
import { TASK_STATUS_CLASSES, VARIANT_CLASSES } from "../styles/themes/classes";

interface StatusOption {
  status: TaskStatus;
  label: string;
  icon: LucideIcon;
}

/**
 * Sheet-visible statuses. `scheduled` isn't here — it's derived from
 * status=next + dueDate, so the user reaches it by picking Next plus a
 * due date in the Due row.
 */
const STATUS_OPTIONS: StatusOption[] = [
  { status: "inbox", label: "Inbox", icon: Inbox },
  { status: "next", label: "Next", icon: Play },
  { status: "in_progress", label: "In progress", icon: Sparkles },
  { status: "waiting", label: "Waiting", icon: Pause },
  { status: "blocked", label: "Blocked", icon: XCircle },
  { status: "someday", label: "Someday", icon: Moon },
  { status: "reference", label: "Reference", icon: BookOpen },
  { status: "done", label: "Done", icon: CheckCircle2 },
  { status: "archived", label: "Archived", icon: Archive },
];

interface VariantDisplay {
  label: string;
  icon: LucideIcon;
  textClassName: string;
}

const VARIANT_DISPLAY: Record<TaskPillVariant, Omit<VariantDisplay, "textClassName">> = {
  inbox: { label: "Inbox", icon: Inbox },
  next: { label: "Next", icon: Play },
  scheduled: { label: "Scheduled", icon: Clock },
  in_progress: { label: "In progress", icon: Sparkles },
  waiting: { label: "Waiting", icon: Pause },
  blocked: { label: "Blocked", icon: XCircle },
  someday: { label: "Someday", icon: Moon },
  reference: { label: "Reference", icon: BookOpen },
  done: { label: "Done", icon: CheckCircle2 },
  archived: { label: "Archived", icon: Archive },
};

export function getVariantDisplay(variant: TaskPillVariant): VariantDisplay {
  const display = VARIANT_DISPLAY[variant];
  return { ...display, textClassName: VARIANT_CLASSES[variant].text };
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
  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.75}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Status</Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={STATUS_OPTIONS}
        keyExtractor={(s) => s.status}
        renderItem={({ item }) => {
          const isSelected = item.status === value;
          const tokenClasses = TASK_STATUS_CLASSES[item.status];
          return (
            <Pressable
              onPress={() => {
                onSelect(item.status);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <UiIcon as={item.icon} className={tokenClasses.text} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item.label}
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
