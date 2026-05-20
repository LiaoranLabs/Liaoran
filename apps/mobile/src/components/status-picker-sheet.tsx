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
import { useThemeColors } from "../styles/themes/use-theme-colors";
import { STATUS_COLORS } from "../styles/themes/colors";

interface StatusOption {
  status: TaskStatus;
  label: string;
  icon: LucideIcon;
  tone: string;
}

/**
 * Sheet-visible statuses. `scheduled` isn't here — it's derived from
 * status=next + dueDate, so the user reaches it by picking Next plus a
 * due date in the Due row.
 */
const STATUS_OPTIONS: StatusOption[] = [
  { status: "inbox", label: "Inbox", icon: Inbox, tone: STATUS_COLORS.neutral.fg },
  { status: "next", label: "Next", icon: Play, tone: STATUS_COLORS.info.fg },
  { status: "in_progress", label: "In progress", icon: Sparkles, tone: STATUS_COLORS.warning.fg },
  { status: "waiting", label: "Waiting", icon: Pause, tone: STATUS_COLORS.accent.fg },
  { status: "blocked", label: "Blocked", icon: XCircle, tone: STATUS_COLORS.danger.fg },
  { status: "someday", label: "Someday", icon: Moon, tone: STATUS_COLORS.neutral.fg },
  { status: "reference", label: "Reference", icon: BookOpen, tone: STATUS_COLORS.neutral.fg },
  { status: "done", label: "Done", icon: CheckCircle2, tone: STATUS_COLORS.success.fg },
  { status: "archived", label: "Archived", icon: Archive, tone: STATUS_COLORS.neutral.fg },
];

interface VariantDisplay {
  label: string;
  icon: LucideIcon;
  tone: string;
}

const VARIANT_DISPLAY: Record<TaskPillVariant, VariantDisplay> = {
  inbox: { label: "Inbox", icon: Inbox, tone: STATUS_COLORS.neutral.fg },
  next: { label: "Next", icon: Play, tone: STATUS_COLORS.info.fg },
  scheduled: { label: "Scheduled", icon: Clock, tone: STATUS_COLORS.info.fg },
  in_progress: { label: "In progress", icon: Sparkles, tone: STATUS_COLORS.warning.fg },
  waiting: { label: "Waiting", icon: Pause, tone: STATUS_COLORS.accent.fg },
  blocked: { label: "Blocked", icon: XCircle, tone: STATUS_COLORS.danger.fg },
  someday: { label: "Someday", icon: Moon, tone: STATUS_COLORS.neutral.fg },
  reference: { label: "Reference", icon: BookOpen, tone: STATUS_COLORS.neutral.fg },
  done: { label: "Done", icon: CheckCircle2, tone: STATUS_COLORS.success.fg },
  archived: { label: "Archived", icon: Archive, tone: STATUS_COLORS.neutral.fg },
};

export function getVariantDisplay(variant: TaskPillVariant): VariantDisplay {
  return VARIANT_DISPLAY[variant];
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

  const c = useThemeColors();
  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.75}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <X color={c.mutedForeground} size={22} />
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
          const Icon = item.icon;
          return (
            <Pressable
              onPress={() => {
                onSelect(item.status);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <Icon color={item.tone} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item.label}
              </Text>
              {isSelected && <Check color={c.primary} size={18} />}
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
