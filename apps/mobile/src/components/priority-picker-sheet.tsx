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

interface PriorityOption {
  value: TaskPriority | null;
  label: string;
  icon: LucideIcon;
  color: string;
}

export const PRIORITY_PICKER_OPTIONS: PriorityOption[] = [
  { value: "urgent", label: "Urgent", icon: ChevronsUp, color: "#f87171" },
  { value: "high", label: "High", icon: ChevronUp, color: "#fbbf24" },
  { value: "medium", label: "Medium", icon: Minus, color: "#8a8f98" },
  { value: "low", label: "Low", icon: ChevronDown, color: "#94a3b8" },
  { value: null, label: "No priority", icon: X, color: "#8a8f98" },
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
          <X color="#8a8f98" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Priority</Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={PRIORITY_PICKER_OPTIONS}
        keyExtractor={(item) => item.value ?? "__none__"}
        renderItem={({ item }) => {
          const Icon = item.icon;
          const selected = item.value === value;
          return (
            <Pressable
              onPress={() => {
                onSelect(item.value);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <Icon color={item.color} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item.label}
              </Text>
              {selected && <Check color="#5e6ad2" size={18} />}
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
