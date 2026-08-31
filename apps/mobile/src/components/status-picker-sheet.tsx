import type { TaskStatus } from "@liaoran/shared";
import {
  LoaderCircle,
  Archive,
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Moon,
  Pause,
  Play,
  X,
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
  {
    status: "in_progress",
    labelKey: "task.status.in_progress",
    icon: LoaderCircle,
  },
  { status: "waiting", labelKey: "task.status.waiting", icon: Pause },
  { status: "someday", labelKey: "task.status.someday", icon: Moon },
  { status: "reference", labelKey: "task.status.reference", icon: BookOpen },
  { status: "done", labelKey: "task.status.done", icon: CheckCircle2 },
  { status: "archived", labelKey: "task.status.archived", icon: Archive },
];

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
          <UiIcon as={X} className="text-muted-foreground" size={22} />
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
              {isSelected && (
                <UiIcon as={Check} className="text-primary" size={18} />
              )}
            </Pressable>
          );
        }}
        ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
      />
    </BottomSheet>
  );
}
