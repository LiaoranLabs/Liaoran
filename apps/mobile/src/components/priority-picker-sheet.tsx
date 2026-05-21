import type { TaskPriority } from "@liaoran/shared";
import {
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Minus,
  type LucideIcon,
  X,
} from "lucide-react-native";
import { FlatList, Pressable, Text, View } from "react-native";
import { BottomSheet } from "./bottom-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { PRIORITY_CLASSES, TONE_CLASSES } from "../styles/themes/classes";

interface PriorityOption {
  value: TaskPriority | null;
  label: string;
  icon: LucideIcon;
}

export const PRIORITY_PICKER_OPTIONS: PriorityOption[] = [
  { value: "urgent", label: "Urgent", icon: ChevronsUp },
  { value: "high", label: "High", icon: ChevronUp },
  { value: "medium", label: "Medium", icon: Minus },
  { value: "low", label: "Low", icon: ChevronDown },
  { value: null, label: "No priority", icon: X },
];

interface PriorityPickerSheetProps {
  open: boolean;
  value: TaskPriority | null;
  onSelect: (next: TaskPriority | null) => void;
  onClose: () => void;
}

export function PriorityPickerSheet({
  open,
  value,
  onSelect,
  onClose,
}: PriorityPickerSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.5}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Priority</Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={PRIORITY_PICKER_OPTIONS}
        keyExtractor={(item) => item.value ?? "__none__"}
        renderItem={({ item }) => {
          const selected = item.value === value;
          const tokenClasses =
            item.value == null
              ? TONE_CLASSES.neutral
              : PRIORITY_CLASSES[item.value];
          return (
            <Pressable
              onPress={() => {
                onSelect(item.value);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <UiIcon as={item.icon} className={tokenClasses.text} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item.label}
              </Text>
              {selected && <UiIcon as={Check} className="text-primary" size={18}  />}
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
