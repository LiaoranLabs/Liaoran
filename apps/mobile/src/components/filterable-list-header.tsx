import type { Project } from "@liaoran/shared";
import { sortProjectsByOrder } from "@liaoran/shared";
import {
  Check,
  ChevronDown,
  Folder,
  Inbox,
  type LucideIcon,
  Search,
  X,
} from "lucide-react-native";
import { useMemo, useState } from "react";
import {
  Animated,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  DEFAULT_OPEN_STATUSES,
  ENERGY_OPTIONS,
  PRIORITY_OPTIONS,
  SORT_OPTIONS,
  STATUS_OPTIONS,
  sameStatuses,
  type TaskFilters,
  type TaskSortKey,
} from "../lib/task-filters";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
import { BottomSheet } from "./bottom-sheet";
import { LabelPickerSheet } from "./label-picker-sheet";
import { Icon as UiIcon } from "./ui/icon";

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);
type SheetKind = "project" | "status" | "priority" | "energy" | "sort";
type SelectActionRow = {
  key: string;
  label: string;
  selected: boolean;
  icon?: LucideIcon;
  onPress: () => void;
};
interface SheetAction {
  label: string;
  onPress: () => void;
}
const SEARCH_REVEAL_HEIGHT = 56;

interface FilterableListHeaderProps {
  title: string;
  filters: TaskFilters;
  projects: Project[] | undefined;
  searchRevealProgress: Animated.Value;
  onFiltersChange: (next: FiltersUpdater) => void;
  onSearchOpenChange: (open: boolean) => void;
}

interface SelectChipProps {
  label: string;
  active?: boolean;
  onPress: () => void;
}

function SelectChip({ label, active = false, onPress }: SelectChipProps) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      className={
        active
          ? "h-9 flex-row items-center gap-1.5 rounded-md border border-primary/45 bg-primary/10 px-3 active:bg-primary/15"
          : "h-9 flex-row items-center gap-1.5 rounded-md border border-border bg-background px-3 active:bg-muted/20"
      }
    >
      <Text
        numberOfLines={1}
        className={
          active
            ? "max-w-32 text-sm font-medium text-primary"
            : "max-w-32 text-sm font-medium text-foreground"
        }
      >
        {label}
      </Text>
      <UiIcon
        as={ChevronDown}
        className={active ? "text-primary" : "text-muted-foreground"}
        size={14}
      />
    </Pressable>
  );
}

function toggleSelected<T extends string>(values: T[], value: T): T[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function summarizeNames(
  names: string[],
  fallback: string,
): { label: string; active: boolean } {
  if (names.length === 0) return { label: fallback, active: false };
  if (names.length <= 2) return { label: names.join(", "), active: true };
  return {
    label: `${names.slice(0, 2).join(", ")} +${names.length - 2}`,
    active: true,
  };
}

function projectLabel(
  projectIds: string[],
  projectsById: Map<string, Project>,
  t: ReturnType<typeof useI18n>["t"],
) {
  const labels = projectIds.map((projectId) =>
    projectId === "none"
      ? t("filters.projectNone")
      : (projectsById.get(projectId)?.name ?? projectId),
  );
  return summarizeNames(labels, t("filters.projectAll")).label;
}

function statusLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (sameStatuses(filters.statuses, DEFAULT_OPEN_STATUSES)) {
    return t("filters.statusDefault");
  }
  if (filters.statuses.length === 0) return t("filters.statusAll");
  const labels = filters.statuses.map((status) =>
    t(`task.status.${status}` as TranslationKey),
  );
  return summarizeNames(labels, t("filters.statusAll")).label;
}

function priorityLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  const labels = filters.priorities.map((priority) =>
    t(`task.priority.${priority}` as TranslationKey),
  );
  return summarizeNames(labels, t("filters.priorityAll")).label;
}

function energyLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  const labels = filters.energyLevels.map((energy) =>
    t(`task.energy.${energy}` as TranslationKey),
  );
  return summarizeNames(labels, t("filters.energyAll")).label;
}

function sortLabel(filters: TaskFilters, t: ReturnType<typeof useI18n>["t"]) {
  const option = SORT_OPTIONS.find((item) => item.value === filters.sort);
  if (!option || option.value === "default") return t("mobile.filters.sort");
  return t(option.labelKey);
}

export function FilterableListHeader({
  title,
  filters,
  projects,
  searchRevealProgress,
  onFiltersChange,
  onSearchOpenChange,
}: FilterableListHeaderProps) {
  const { t } = useI18n();
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const [labelSheet, setLabelSheet] = useState<"context" | "label" | null>(null);
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects ?? []),
    [projects],
  );
  const projectsById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const project of sortedProjects) map.set(project.id, project);
    return map;
  }, [sortedProjects]);
  const contexts = summarizeNames(filters.contexts, t("filters.allContexts"));
  const labels = summarizeNames(filters.labels, t("filters.allLabels"));

  function patchFilters(patch: Partial<TaskFilters>) {
    onFiltersChange((prev) => ({ ...prev, ...patch }));
  }

  const projectRows: SelectActionRow[] = [
    {
      key: "none",
      label: t("filters.projectNone"),
      selected: filters.projectIds.includes("none"),
      icon: Inbox,
      onPress: () =>
        patchFilters({ projectIds: toggleSelected(filters.projectIds, "none") }),
    },
    ...sortedProjects.map((project) => ({
      key: project.id,
      label: project.name,
      selected: filters.projectIds.includes(project.id),
      icon: Folder,
      onPress: () =>
        patchFilters({
          projectIds: toggleSelected(filters.projectIds, project.id),
        }),
    })),
  ];

  const statusRows: SelectActionRow[] = [
    ...STATUS_OPTIONS.map((status) => ({
      key: status,
      label: t(`task.status.${status}` as TranslationKey),
      selected: filters.statuses.includes(status),
      onPress: () =>
        patchFilters({
          statuses: toggleSelected(filters.statuses, status),
        }),
    })),
  ];

  const priorityRows: SelectActionRow[] = [
    ...PRIORITY_OPTIONS.map((option) => ({
      key: option.value,
      label: t(option.labelKey),
      selected: filters.priorities.includes(option.value),
      onPress: () =>
        patchFilters({
          priorities: toggleSelected(filters.priorities, option.value),
        }),
    })),
  ];

  const energyRows: SelectActionRow[] = [
    ...ENERGY_OPTIONS.map((option) => ({
      key: option.value,
      label: t(option.labelKey),
      selected: filters.energyLevels.includes(option.value),
      onPress: () =>
        patchFilters({
          energyLevels: toggleSelected(filters.energyLevels, option.value),
        }),
    })),
  ];

  const sortRows: SelectActionRow[] = SORT_OPTIONS.map((option) => ({
    key: option.value,
    label: t(option.labelKey),
    selected: filters.sort === option.value,
    onPress: () => {
      patchFilters({ sort: option.value as TaskSortKey });
      setSheet(null);
    },
  }));

  const activeSheetRows: SelectActionRow[] =
    sheet === "project"
      ? projectRows
      : sheet === "status"
        ? statusRows
        : sheet === "priority"
          ? priorityRows
          : sheet === "energy"
            ? energyRows
            : sheet === "sort"
              ? sortRows
              : [];
  const activeSheetAction: SheetAction | null =
    sheet === "status"
      ? {
          label:
            filters.statuses.length === 0
              ? t("filters.statusDefault")
              : t("filters.statusAll"),
          onPress: () =>
            patchFilters({
              statuses:
                filters.statuses.length === 0 ? DEFAULT_OPEN_STATUSES : [],
            }),
        }
      : sheet === "project" && filters.projectIds.length > 0
        ? {
            label: t("filters.projectAll"),
            onPress: () => patchFilters({ projectIds: [] }),
          }
        : sheet === "priority" && filters.priorities.length > 0
          ? {
              label: t("filters.priorityAll"),
              onPress: () => patchFilters({ priorities: [] }),
            }
          : sheet === "energy" && filters.energyLevels.length > 0
            ? {
                label: t("filters.energyAll"),
                onPress: () => patchFilters({ energyLevels: [] }),
              }
            : null;
  const activeSheetTitle =
    sheet === "project"
      ? t("mobile.filters.project")
      : sheet === "status"
        ? t("mobile.filters.status")
        : sheet === "priority"
          ? t("mobile.filters.priority")
          : sheet === "energy"
            ? t("mobile.filters.energy")
            : sheet === "sort"
              ? t("mobile.filters.sort")
              : "";

  function clearSearchAndHide() {
    patchFilters({ search: "" });
    onSearchOpenChange(false);
  }

  const searchHeight = searchRevealProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, SEARCH_REVEAL_HEIGHT],
  });

  return (
    <View className="border-b border-border/50 bg-background">
      <View className="px-4 pb-2 items-center justify-center">
        <Text
          className="text-foreground text-2xl font-semibold text-center"
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
      </View>

      <Animated.View
        style={{
          height: searchHeight,
          opacity: searchRevealProgress,
          overflow: "hidden",
        }}
      >
        <View className="px-4 pb-3">
          <View className="min-h-11 flex-row items-center rounded-lg border border-border bg-muted/15 px-3">
            <UiIcon as={Search} className="text-muted-foreground" size={16} />
            <TextInput
              value={filters.search}
              onChangeText={(search) => patchFilters({ search })}
              placeholder={t("mobile.filters.searchPlaceholder")}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              className="ml-2 flex-1 text-foreground"
              style={{
                fontSize: 16,
                lineHeight: 20,
                paddingVertical: 10,
                textAlignVertical: "center",
                includeFontPadding: false,
              }}
            />
            <Pressable
              onPress={clearSearchAndHide}
              hitSlop={8}
              className="ml-2 rounded-full p-1 active:bg-muted/30"
            >
              <UiIcon as={X} className="text-muted-foreground" size={16} />
            </Pressable>
          </View>
        </View>
      </Animated.View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-4 pb-3"
      >
        <SelectChip
          label={projectLabel(filters.projectIds, projectsById, t)}
          active={filters.projectIds.length > 0}
          onPress={() => setSheet("project")}
        />
        <SelectChip
          label={statusLabel(filters, t)}
          active={!sameStatuses(filters.statuses, DEFAULT_OPEN_STATUSES)}
          onPress={() => setSheet("status")}
        />
        <SelectChip
          label={priorityLabel(filters, t)}
          active={filters.priorities.length > 0}
          onPress={() => setSheet("priority")}
        />
        <SelectChip
          label={energyLabel(filters, t)}
          active={filters.energyLevels.length > 0}
          onPress={() => setSheet("energy")}
        />
        <SelectChip
          label={contexts.label}
          active={contexts.active}
          onPress={() => setLabelSheet("context")}
        />
        <SelectChip
          label={labels.label}
          active={labels.active}
          onPress={() => setLabelSheet("label")}
        />
        <SelectChip
          label={sortLabel(filters, t)}
          active={filters.sort !== "default"}
          onPress={() => setSheet("sort")}
        />
      </ScrollView>

      <BottomSheet
        open={sheet !== null}
        onClose={() => setSheet(null)}
        maxHeightRatio={0.75}
      >
        <View className="flex-row items-center justify-between gap-2 px-4 py-3 border-b border-border">
          <View className="w-24 items-start">
            {activeSheetAction && (
              <Pressable onPress={activeSheetAction.onPress} hitSlop={8}>
                <Text
                  className="text-primary text-sm font-medium"
                  numberOfLines={1}
                >
                  {activeSheetAction.label}
                </Text>
              </Pressable>
            )}
          </View>
          <Text className="text-foreground text-base font-semibold">
            {activeSheetTitle}
          </Text>
          <View className="w-24 items-end">
            <Pressable onPress={() => setSheet(null)} hitSlop={8}>
              <UiIcon as={X} className="text-muted-foreground" size={22} />
            </Pressable>
          </View>
        </View>
        <FlatList
          style={{ flexShrink: 1 }}
          data={activeSheetRows}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => {
            const Icon = item.icon;
            return (
              <Pressable
                onPress={item.onPress}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                {Icon ? (
                  <UiIcon
                    as={Icon}
                    className="text-muted-foreground"
                    size={18}
                  />
                ) : (
                  <View className="w-[18px]" />
                )}
                <Text className="text-foreground text-base ml-3 flex-1">
                  {item.label}
                </Text>
                {item.selected && (
                  <UiIcon as={Check} className="text-primary" size={18} />
                )}
              </Pressable>
            );
          }}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
        />
      </BottomSheet>

      <LabelPickerSheet
        open={labelSheet === "context"}
        kind="context"
        selectedNames={filters.contexts}
        onCommit={(contexts) => patchFilters({ contexts })}
        onClose={() => setLabelSheet(null)}
      />
      <LabelPickerSheet
        open={labelSheet === "label"}
        kind="label"
        selectedNames={filters.labels}
        onCommit={(labels) => patchFilters({ labels })}
        onClose={() => setLabelSheet(null)}
      />
    </View>
  );
}
