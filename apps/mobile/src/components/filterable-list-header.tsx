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
  STATUS_PRESETS,
  findStatusPreset,
  sameStatuses,
  type EnergyLevel,
  type ProjectFilterValue,
  type TaskFilters,
  type TaskSortKey,
} from "../lib/task-filters";
import { useI18n } from "../lib/i18n";
import { BottomSheet } from "./bottom-sheet";
import { LabelPickerSheet } from "./label-picker-sheet";
import { Icon as UiIcon } from "./ui/icon";

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);
type SheetKind = "project" | "status" | "priority" | "energy" | "sort";
type SelectValue =
  | ProjectFilterValue
  | TaskFilters["statuses"]
  | TaskFilters["priorities"]
  | EnergyLevel[]
  | TaskSortKey;
type AnySelectRow = SelectRow<SelectValue>;

interface FilterableListHeaderProps {
  title: string;
  filters: TaskFilters;
  projects: Project[] | undefined;
  searchVisible: boolean;
  onFiltersChange: (next: FiltersUpdater) => void;
  onSearchVisibleChange: (visible: boolean) => void;
}

interface SelectChipProps {
  label: string;
  active?: boolean;
  onPress: () => void;
}

interface SelectRow<T> {
  key: string;
  label: string;
  value: T;
  selected: boolean;
  icon?: LucideIcon;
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

function summarizeNames(
  names: string[],
  fallback: string,
): { label: string; active: boolean } {
  if (names.length === 0) return { label: fallback, active: false };
  if (names.length === 1) return { label: names[0], active: true };
  return { label: `${names[0]} +${names.length - 1}`, active: true };
}

function projectLabel(
  value: ProjectFilterValue,
  projects: Project[],
  t: ReturnType<typeof useI18n>["t"],
) {
  if (value === undefined) return t("mobile.project.allTasks");
  if (value === null) return t("mobile.project.noProjectTitle");
  return (
    projects.find((project) => project.id === value)?.name ??
    t("mobile.project.fallback")
  );
}

function statusLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (filters.statuses.length === 0) return t("mobile.filters.statusAll");
  const preset = findStatusPreset(filters.statuses);
  if (preset) return t(preset.labelKey);
  return `${t("mobile.filters.status")} ${filters.statuses.length}`;
}

function priorityLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (filters.priorities.length !== 1) return t("mobile.filters.priority");
  const option = PRIORITY_OPTIONS.find((item) => item.value === filters.priorities[0]);
  return option ? t(option.labelKey) : t("mobile.filters.priority");
}

function energyLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (filters.energyLevels.length !== 1) return t("mobile.filters.energy");
  const option = ENERGY_OPTIONS.find((item) => item.value === filters.energyLevels[0]);
  return option ? t(option.labelKey) : t("mobile.filters.energy");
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
  searchVisible,
  onFiltersChange,
  onSearchVisibleChange,
}: FilterableListHeaderProps) {
  const { t } = useI18n();
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const [labelSheet, setLabelSheet] = useState<"context" | "label" | null>(null);
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects ?? []),
    [projects],
  );
  const contexts = summarizeNames(filters.contexts, t("mobile.filters.context"));
  const labels = summarizeNames(filters.labels, t("mobile.filters.label"));

  function patchFilters(patch: Partial<TaskFilters>) {
    onFiltersChange((prev) => ({ ...prev, ...patch }));
  }

  const projectRows: SelectRow<ProjectFilterValue>[] = [
    {
      key: "all",
      label: t("mobile.project.allTasks"),
      value: undefined,
      selected: filters.project === undefined,
      icon: Folder,
    },
    {
      key: "none",
      label: t("mobile.project.noProjectTitle"),
      value: null,
      selected: filters.project === null,
      icon: Inbox,
    },
    ...sortedProjects.map((project) => ({
      key: project.id,
      label: project.name,
      value: project.id,
      selected: filters.project === project.id,
      icon: Folder,
    })),
  ];

  const statusRows: SelectRow<TaskFilters["statuses"]>[] = [
    {
      key: "all",
      label: t("mobile.filters.statusAll"),
      value: [],
      selected: filters.statuses.length === 0,
    },
    ...STATUS_PRESETS.map((preset) => ({
      key: preset.id,
      label: t(preset.labelKey),
      value: preset.statuses,
      selected: sameStatuses(filters.statuses, preset.statuses),
    })),
  ];

  const priorityRows: SelectRow<TaskFilters["priorities"]>[] = [
    {
      key: "all",
      label: t("filters.priorityAll"),
      value: [],
      selected: filters.priorities.length === 0,
    },
    ...PRIORITY_OPTIONS.map((option) => ({
      key: option.value,
      label: t(option.labelKey),
      value: [option.value],
      selected:
        filters.priorities.length === 1 &&
        filters.priorities[0] === option.value,
    })),
  ];

  const energyRows: SelectRow<EnergyLevel[]>[] = [
    {
      key: "all",
      label: t("mobile.energy.noPreference"),
      value: [],
      selected: filters.energyLevels.length === 0,
    },
    ...ENERGY_OPTIONS.map((option) => ({
      key: option.value,
      label: t(option.labelKey),
      value: [option.value],
      selected:
        filters.energyLevels.length === 1 &&
        filters.energyLevels[0] === option.value,
    })),
  ];

  const sortRows: SelectRow<TaskSortKey>[] = SORT_OPTIONS.map((option) => ({
    key: option.value,
    label: t(option.labelKey),
    value: option.value,
    selected: filters.sort === option.value,
  }));

  const activeSheetRows: AnySelectRow[] =
    sheet === "project"
      ? (projectRows as AnySelectRow[])
      : sheet === "status"
        ? (statusRows as AnySelectRow[])
        : sheet === "priority"
          ? (priorityRows as AnySelectRow[])
          : sheet === "energy"
            ? (energyRows as AnySelectRow[])
            : sheet === "sort"
              ? (sortRows as AnySelectRow[])
              : [];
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

  function selectActiveRow(value: SelectValue) {
    if (sheet === "project") patchFilters({ project: value as ProjectFilterValue });
    if (sheet === "status") patchFilters({ statuses: value as TaskFilters["statuses"] });
    if (sheet === "priority") patchFilters({ priorities: value as TaskFilters["priorities"] });
    if (sheet === "energy") patchFilters({ energyLevels: value as EnergyLevel[] });
    if (sheet === "sort") patchFilters({ sort: value as TaskSortKey });
    setSheet(null);
  }

  function clearSearchAndHide() {
    patchFilters({ search: "" });
    onSearchVisibleChange(false);
  }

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

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-4 pb-3"
      >
        <SelectChip
          label={projectLabel(filters.project, sortedProjects, t)}
          active={filters.project !== undefined}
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

      {(searchVisible || filters.search.length > 0) && (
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
      )}

      <BottomSheet
        open={sheet !== null}
        onClose={() => setSheet(null)}
        maxHeightRatio={0.75}
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <View className="w-6" />
          <Text className="text-foreground text-base font-semibold">
            {activeSheetTitle}
          </Text>
          <Pressable onPress={() => setSheet(null)} hitSlop={8}>
            <UiIcon as={X} className="text-muted-foreground" size={22} />
          </Pressable>
        </View>
        <FlatList
          style={{ flexShrink: 1 }}
          data={activeSheetRows}
          keyExtractor={(item) => item.key}
          renderItem={({ item }) => {
            const Icon = item.icon;
            return (
              <Pressable
                onPress={() => selectActiveRow(item.value)}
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
