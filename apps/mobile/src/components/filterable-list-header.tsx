import { SlidersHorizontal } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import {
  isDefaultFilters,
  summarizeFilters,
  type TaskFilters,
} from "../lib/task-filters";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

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
  const { t } = useI18n();
  const filtered = !isDefaultFilters(filters);
  const summary = summarizeFilters(filters, projects, t);
  return (
    <View>
      <View className="px-4 pt-3.5 pb-1.5 flex-row items-center justify-between">
        <Text className="text-muted-foreground text-sm font-medium uppercase tracking-wider">
          {title}
        </Text>
        <Pressable
          onPress={onOpenFilter}
          hitSlop={8}
          accessibilityLabel={t("mobile.filters.filter")}
          className="min-h-10 flex-row items-center gap-2 px-3 py-2 rounded-md active:bg-muted/20"
        >
          <UiIcon
            as={SlidersHorizontal}
            className={filtered ? "text-primary" : "text-muted-foreground"}
            size={18}
          />
          <Text
            className={
              filtered
                ? "text-primary text-base font-medium"
                : "text-muted-foreground text-base"
            }
          >
            {t("mobile.filters.filter")}
          </Text>
        </Pressable>
      </View>
      <Pressable
        onPress={onOpenFilter}
        className="px-4 pb-3"
        accessibilityLabel={t("mobile.filters.editFilters")}
      >
        <Text
          className="text-muted-foreground text-sm"
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {summary}
        </Text>
      </Pressable>
    </View>
  );
}
