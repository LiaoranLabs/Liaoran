import { SlidersHorizontal } from "lucide-react-native";
import { Pressable, Text, View } from "react-native";
import { isDefaultFilters, type TaskFilters } from "../lib/task-filters";
import { useI18n } from "../lib/i18n";
import { Icon as UiIcon } from "./ui/icon";

interface FilterableListHeaderProps {
  title: string;
  filters: TaskFilters;
  onOpenFilter: () => void;
}

/**
 * Static top bar for Tasks / Today / Calendar. The big per-project
 * page header lives inside ProjectPager so it animates with the swipe.
 */
export function FilterableListHeader({
  title,
  filters,
  onOpenFilter,
}: FilterableListHeaderProps) {
  const { t } = useI18n();
  const filtered = !isDefaultFilters(filters);
  return (
    <View>
      <View className="relative min-h-16 px-4 flex-row items-center justify-end">
        <View
          pointerEvents="none"
          className="absolute inset-y-0 items-center justify-center"
          style={{ left: 96, right: 96 }}
        >
          <Text
            className="text-foreground text-2xl font-semibold text-center"
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
        </View>
        <Pressable
          onPress={onOpenFilter}
          hitSlop={8}
          accessibilityLabel={t("mobile.filters.filter")}
          className="min-h-10 shrink-0 flex-row items-center gap-2 px-3 py-2 rounded-md active:bg-muted/20"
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
    </View>
  );
}
