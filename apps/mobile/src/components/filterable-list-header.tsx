import { SlidersHorizontal } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import {
  isDefaultFilters,
  summarizeFilters,
  type TaskFilters,
} from "../lib/task-filters";
import { useThemeColors } from "../styles/themes/use-theme-colors";

interface FilterableListHeaderProps {
  title: string;
  filters: TaskFilters;
  onOpenFilter: () => void;
  projects: { id: string; name: string }[] | undefined;
}

/**
 * Static top bar for Tasks / Today / Calendar: small tab title +
 * Filter button + one-line filter summary. The big per-project page
 * header lives inside ProjectPager so it animates with the swipe.
 */
export function FilterableListHeader({
  title,
  filters,
  onOpenFilter,
  projects,
}: FilterableListHeaderProps) {
  const c = useThemeColors();
  const filtered = !isDefaultFilters(filters);
  const summary = summarizeFilters(filters, projects);
  return (
    <View>
      <View className="px-4 pt-3 pb-1 flex-row items-center justify-between">
        <Text className="text-muted-foreground text-xs font-medium uppercase tracking-wider">
          {title}
        </Text>
        <Pressable
          onPress={onOpenFilter}
          hitSlop={8}
          accessibilityLabel="Filter"
          className="flex-row items-center gap-1.5 px-2 py-1 rounded-md active:bg-muted/20"
        >
          <SlidersHorizontal
            color={filtered ? c.primary : c.mutedForeground}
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
    </View>
  );
}
