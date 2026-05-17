import { SlidersHorizontal } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import {
  isDefaultFilters,
  summarizeFilters,
  type TaskFilters,
} from "../lib/task-filters";

interface FilterableListHeaderProps {
  title: string;
  filters: TaskFilters;
  onOpenFilter: () => void;
  projects: { id: string; name: string }[] | undefined;
}

/**
 * Shared header for Tasks / Today / Calendar: large title + Filter
 * button that opens the sheet, plus a one-line summary of the active
 * filters (also tappable to open the sheet).
 */
export function FilterableListHeader({
  title,
  filters,
  onOpenFilter,
  projects,
}: FilterableListHeaderProps) {
  const filtered = !isDefaultFilters(filters);
  const summary = summarizeFilters(filters, projects);
  return (
    <>
      <View className="px-4 pt-4 pb-2 flex-row items-center justify-between">
        <Text className="text-foreground text-2xl font-semibold">{title}</Text>
        <Pressable
          onPress={onOpenFilter}
          hitSlop={8}
          accessibilityLabel="Filter"
          className="flex-row items-center gap-1.5 px-2 py-1 rounded-md active:bg-muted/20"
        >
          <SlidersHorizontal
            color={filtered ? "#5e6ad2" : "#8a8f98"}
            size={18}
          />
          <Text
            className={
              filtered
                ? "text-primary text-sm font-medium"
                : "text-muted-foreground text-sm"
            }
          >
            Filter
          </Text>
        </Pressable>
      </View>
      <Pressable
        onPress={onOpenFilter}
        className="px-4 pb-2"
        accessibilityLabel="Edit filters"
      >
        <Text
          className="text-muted-foreground text-xs"
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {summary}
        </Text>
      </Pressable>
    </>
  );
}
