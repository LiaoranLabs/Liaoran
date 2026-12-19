import { ownerFiltersForSpace } from "@liaoran/shared";
import { LiaoranIcon } from "./logo-mark";
import {
  hasTaskSort,
  sortProjectsByOrder,
  TASK_SORT_OPTIONS,
  type Project,
  type Section,
} from "@liaoran/shared";
import {
  LoaderCircle,
  Archive,
  ArrowUpDown,
  AtSign,
  Battery,
  BatteryMedium,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Circle,
  CircleDashed,
  Clock,
  Folder,
  FolderX,
  Layers,
  ListFilter,
  Minus,
  Moon,
  Pause,
  Pencil,
  Play,
  type LucideIcon,
  Search,
  Tag,
  Type,
  User,
  Users,
  X,
  XCircle,
  Zap,
} from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  DEFAULT_OPEN_STATUSES,
  DEFAULT_TASK_FILTERS,
  ENERGY_OPTIONS,
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  sameStatuses,
  type TaskFilters,
  type TaskSortKey,
} from "../lib/task-filters";
import { useI18n } from "../lib/i18n";
import { FILTERABLE_LIST_SEARCH_ROW_HEIGHT } from "../lib/filterable-list-search-row";
import {
  FILTER_NONE_ID,
  filterSectionsForProjectFilter,
  reconcileSectionIdsForProjectFilter,
  shouldShowSectionFilter,
} from "@liaoran/shared";
import { filterLabelledOptions } from "../lib/filter-options";
import {
  ownerFilterOptions,
  ownerFilterPresentation,
  toggleOwnerFilter,
  type OwnerFilterIcon,
  type OwnerFilterGroup,
} from "../lib/owner-filter";
import { useOrganizationPeople } from "../lib/use-organization-people";
import { useSpaceSnapshot } from "../stores/space-store";
import type { TranslationKey } from "../locales";
import { searchInputStyles } from "../styles/search-input";
import { BottomSheet } from "./bottom-sheet";
import { LabelPickerSheet } from "./label-picker-sheet";
import { SpaceSwitcher } from "./space-switcher";
import { TaskUpdateBell } from "./task-update-bell";
import { Icon as UiIcon } from "./ui/icon";

type FiltersUpdater = TaskFilters | ((prev: TaskFilters) => TaskFilters);
type SheetKind =
  | "project"
  | "section"
  | "status"
  | "priority"
  | "energy"
  | "owner"
  | "sort";
type SelectActionRow = {
  key: string;
  label: string;
  selected: boolean;
  icon?: LucideIcon;
  order?: number;
  selectionRole?: "checkbox" | "radio";
  disabled?: boolean;
  separatorAfter?: boolean;
  ownerGroup?: OwnerFilterGroup;
  onPress: () => void;
};
interface SheetAction {
  label: string;
  onPress: () => void;
}

const STATUS_ICON = {
  inbox: Circle,
  next: Play,
  in_progress: LoaderCircle,
  waiting: Pause,
  blocked: XCircle,
  someday: Moon,
  reference: BookOpen,
  done: CheckCircle2,
  archived: Archive,
} satisfies Record<string, LucideIcon>;

const PRIORITY_ICON = {
  urgent: ChevronsUp,
  high: ChevronUp,
  medium: Minus,
  low: ChevronDown,
} satisfies Record<string, LucideIcon>;

const ENERGY_ICON = {
  high: Zap,
  medium: BatteryMedium,
  low: Battery,
} satisfies Record<string, LucideIcon>;

const SORT_ICON = {
  priority: ChevronsUp,
  due: CalendarClock,
  status: ListFilter,
  energy: Zap,
  updated: Clock,
  created: Pencil,
  title: Type,
} satisfies Record<TaskSortKey, LucideIcon>;

const OWNER_TRIGGER_ICONS = {
  all: Users,
  unassigned: CircleDashed,
  human: User,
  liaoran: LiaoranIcon,
} satisfies Record<OwnerFilterIcon, LucideIcon>;

interface FilterableListHeaderProps {
  title: string;
  filters: TaskFilters;
  projects: Project[] | undefined;
  sections?: Section[] | undefined;
  showStatusFilter?: boolean;
  onFiltersChange: (next: FiltersUpdater) => void;
}

interface FilterableListSearchRowProps {
  filters: TaskFilters;
  onFiltersChange: (next: FiltersUpdater) => void;
}

interface SelectChipProps {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  onPress: () => void;
}

interface FilterChipConfig extends Omit<SelectChipProps, "active"> {
  key: Exclude<SheetKind, "sort"> | "label" | "context";
  selected: boolean;
  visible?: boolean;
}

const EMPTY_SECTIONS: Section[] = [];

function SelectChip({ label, icon, active = false, onPress }: SelectChipProps) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={
        active
          ? "min-h-10 flex-row items-center gap-1.5 rounded-xl border border-primary/45 bg-primary/10 px-3 active:bg-primary/15"
          : "min-h-10 flex-row items-center gap-1.5 rounded-xl border border-border bg-card px-3 active:bg-muted"
      }
    >
      <UiIcon
        as={icon}
        className={active ? "text-primary" : "text-muted-foreground"}
        size={14}
        aria-hidden={true}
      />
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

function SelectActionListItem({ item }: { item: SelectActionRow }) {
  const Icon = item.icon;
  const isRadio = item.selectionRole === "radio";
  return (
    <Pressable
      onPress={item.onPress}
      disabled={item.disabled}
      accessibilityRole={isRadio ? "radio" : "checkbox"}
      accessibilityState={{ checked: item.selected, disabled: !!item.disabled }}
      className={`flex-row items-center px-4 py-3 active:bg-muted ${item.disabled ? "opacity-50" : ""}`}
    >
      <CheckboxIndicator checked={item.selected} radio={isRadio} />
      {Icon ? (
        <UiIcon as={Icon} className="ml-3 text-muted-foreground" size={18} />
      ) : (
        <View className="ml-3 w-[18px]" />
      )}
      <Text className="text-foreground text-base ml-3 flex-1">
        {item.label}
      </Text>
      {item.order !== undefined && (
        <Text className="mr-3 text-xs tabular-nums text-muted-foreground">
          {item.order}
        </Text>
      )}
    </Pressable>
  );
}

function SortIconButton({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={
        active
          ? "size-10 items-center justify-center rounded-xl border border-primary/45 bg-primary/10 active:bg-primary/15"
          : "size-10 items-center justify-center rounded-xl border border-border bg-card active:bg-muted"
      }
    >
      <UiIcon
        as={ArrowUpDown}
        className={active ? "text-primary" : "text-muted-foreground"}
        size={16}
      />
    </Pressable>
  );
}

function CheckboxIndicator({
  checked,
  radio = false,
}: {
  checked: boolean;
  radio?: boolean;
}) {
  return (
    <View
      className={
        checked
          ? radio
            ? "h-5 w-5 items-center justify-center rounded-full border border-primary bg-primary"
            : "h-5 w-5 items-center justify-center rounded border border-primary bg-primary"
          : radio
            ? "h-5 w-5 rounded-full border border-border bg-background"
            : "h-5 w-5 rounded border border-border bg-background"
      }
    >
      {checked &&
        (radio ? (
          <View className="h-2 w-2 rounded-full bg-primary-foreground" />
        ) : (
          <UiIcon
            as={Check}
            className="text-primary-foreground"
            size={14}
            strokeWidth={3}
          />
        ))}
    </View>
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
    projectId === FILTER_NONE_ID
      ? t("filters.projectNone")
      : (projectsById.get(projectId)?.name ?? projectId),
  );
  return summarizeNames(labels, t("mobile.filters.project")).label;
}

function sectionLabel(
  sectionIds: string[],
  sectionsById: Map<string, Section>,
  t: ReturnType<typeof useI18n>["t"],
) {
  const labels = sectionIds.map((sectionId) =>
    sectionId === FILTER_NONE_ID
      ? t("filters.sectionNone")
      : (sectionsById.get(sectionId)?.title ?? sectionId),
  );
  return summarizeNames(labels, t("mobile.filters.section")).label;
}

function statusLabel(filters: TaskFilters, t: ReturnType<typeof useI18n>["t"]) {
  if (sameStatuses(filters.statuses, DEFAULT_OPEN_STATUSES)) {
    return t("mobile.filters.status");
  }
  const labels = filters.statuses.map((status) =>
    t(`task.status.${status}` as TranslationKey),
  );
  return summarizeNames(labels, t("mobile.filters.status")).label;
}

function priorityLabel(
  filters: TaskFilters,
  t: ReturnType<typeof useI18n>["t"],
) {
  const labels = filters.priorities.map((priority) =>
    t(`task.priority.${priority}` as TranslationKey),
  );
  return summarizeNames(labels, t("mobile.filters.priority")).label;
}

function energyLabel(filters: TaskFilters, t: ReturnType<typeof useI18n>["t"]) {
  const labels = filters.energyLevels.map((energy) =>
    t(`task.energy.${energy}` as TranslationKey),
  );
  return summarizeNames(labels, t("mobile.filters.energy")).label;
}

function sortLabel(filters: TaskFilters, t: ReturnType<typeof useI18n>["t"]) {
  const labels = filters.sortKeys
    .map((key) => TASK_SORT_OPTIONS.find((option) => option.key === key))
    .filter((option): option is (typeof TASK_SORT_OPTIONS)[number] => !!option)
    .map((option) => t(option.labelKey));
  return labels.length > 0
    ? `${t("task.sort.label")}: ${labels.join(" -> ")}`
    : t("task.sort.label");
}

export const FilterableListSearchRow = memo(function FilterableListSearchRow({
  filters,
  onFiltersChange,
}: FilterableListSearchRowProps) {
  const { t } = useI18n();
  const clearSearch = useCallback(() => {
    onFiltersChange((prev) => ({ ...prev, search: "" }));
  }, [onFiltersChange]);
  const placeholder =
    Platform.OS === "web"
      ? t("mobile.filters.searchPlaceholder")
      : t("mobile.filters.search");

  return (
    <View
      className="bg-background px-4 py-1.5"
      style={{ height: FILTERABLE_LIST_SEARCH_ROW_HEIGHT }}
    >
      <View className="min-h-11 flex-row items-center rounded-lg border border-border bg-muted px-3">
        <UiIcon as={Search} className="text-muted-foreground" size={16} />
        <TextInput
          value={filters.search}
          onChangeText={(search) =>
            onFiltersChange((prev) => ({ ...prev, search }))
          }
          placeholder={placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          multiline={false}
          numberOfLines={1}
          scrollEnabled={false}
          className="ml-2 min-w-0 flex-1 text-foreground"
          style={searchInputStyles.standard}
        />
        {filters.search.length > 0 ? (
          <Pressable
            onPress={clearSearch}
            hitSlop={8}
            className="ml-2 rounded-full p-1 active:bg-muted"
          >
            <UiIcon as={X} className="text-muted-foreground" size={16} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

function ListHeaderTitle({ title }: { title: string }) {
  const [textWidth, setTextWidth] = useState(0);
  const underlineWidth = Platform.OS === "web" ? "100%" : textWidth;

  return (
    <View className="max-w-full pb-1">
      <Text
        className="text-center text-[25px] font-bold leading-[35px] text-foreground"
        numberOfLines={1}
        ellipsizeMode="tail"
        onTextLayout={
          Platform.OS === "web"
            ? undefined
            : ({ nativeEvent }) =>
                setTextWidth(Math.ceil(nativeEvent.lines[0]?.width ?? 0))
        }
      >
        {title}
      </Text>
      {underlineWidth ? (
        <Svg
          width={underlineWidth}
          height={4}
          viewBox="0 0 280 24"
          preserveAspectRatio="none"
          pointerEvents="none"
          accessible={false}
          style={{
            position: "absolute",
            bottom: 0,
            alignSelf: "center",
            maxWidth: "100%",
          }}
        >
          <Path
            d="M4 15Q112-9 268 8Q283 11 272 15Q137 7 13 23Q-4 24 4 15Z"
            fill="#ffba15"
          />
        </Svg>
      ) : null}
    </View>
  );
}

export const FilterableListHeader = memo(function FilterableListHeader({
  title,
  filters,
  projects,
  sections,
  showStatusFilter = true,
  onFiltersChange,
}: FilterableListHeaderProps) {
  const { t } = useI18n();
  const { space, userId } = useSpaceSnapshot();
  const organization = space?.kind === "organization";
  const people = useOrganizationPeople();
  const selectedOwners = ownerFiltersForSpace(filters.owner, organization);
  const ownerPresentations = selectedOwners.map((owner) =>
    ownerFilterPresentation(owner, people.data ?? [], t),
  );
  const ownerPresentation = {
    icon: ownerPresentations.length === 1 ? ownerPresentations[0]!.icon : "all" as const,
    label: summarizeNames(ownerPresentations.map((item) => item.label), t("filters.owner.title")).label,
  };
  const [sheet, setSheet] = useState<SheetKind | null>(null);
  const [sheetQuery, setSheetQuery] = useState("");
  const [labelSheet, setLabelSheet] = useState<"context" | "label" | null>(
    null,
  );
  const sortedProjects = useMemo(
    () => sortProjectsByOrder(projects ?? []),
    [projects],
  );
  const sortedSections = sections ?? EMPTY_SECTIONS;
  const projectsById = useMemo(() => {
    const map = new Map<string, Project>();
    for (const project of sortedProjects) map.set(project.id, project);
    return map;
  }, [sortedProjects]);
  const sectionsById = useMemo(() => {
    const map = new Map<string, Section>();
    for (const section of sortedSections) map.set(section.id, section);
    return map;
  }, [sortedSections]);
  const showSectionFilter = shouldShowSectionFilter(filters.projectIds);
  const contexts = summarizeNames(
    filters.contexts,
    t("mobile.filters.context"),
  );
  const labels = summarizeNames(filters.labels, t("mobile.filters.label"));

  function patchFilters(patch: Partial<TaskFilters>) {
    onFiltersChange((prev) => ({ ...prev, ...patch }));
  }

  function selectOwner(owner: Parameters<typeof toggleOwnerFilter>[1]) {
    onFiltersChange((prev) => ({ ...prev, owner: toggleOwnerFilter(ownerFiltersForSpace(prev.owner, organization), owner) }));
  }

  function openSheet(next: SheetKind) {
    if (next === "owner" && organization) void people.refetch();
    setSheetQuery("");
    setSheet(next);
  }

  function patchProjectIds(projectIds: string[]) {
    patchFilters({
      projectIds,
      sectionIds: reconcileSectionIdsForProjectFilter(
        filters.sectionIds,
        sortedSections,
        projectIds,
      ),
    });
  }

  const selectedProjectIds = new Set(filters.projectIds);
  const selectedSectionIds = new Set(filters.sectionIds);
  const projectRows: SelectActionRow[] = [
    {
      key: FILTER_NONE_ID,
      label: t("filters.projectNone"),
      selected: filters.projectIds.includes(FILTER_NONE_ID),
      icon: FolderX,
      onPress: () =>
        patchProjectIds(toggleSelected(filters.projectIds, FILTER_NONE_ID)),
    },
    ...sortedProjects.map((project) => ({
      key: project.id,
      label: project.name,
      selected: selectedProjectIds.has(project.id),
      icon: Folder,
      onPress: () =>
        patchProjectIds(toggleSelected(filters.projectIds, project.id)),
    })),
  ];
  const filteredProjectRows = filterLabelledOptions(
    projectRows,
    sheet === "project" ? sheetQuery : "",
  );

  const sectionRows: SelectActionRow[] = [
    {
      key: FILTER_NONE_ID,
      label: t("filters.sectionNone"),
      selected: filters.sectionIds.includes(FILTER_NONE_ID),
      icon: Layers,
      onPress: () =>
        patchFilters({
          sectionIds: toggleSelected(filters.sectionIds, FILTER_NONE_ID),
        }),
    },
    ...filterSectionsForProjectFilter(sortedSections, filters.projectIds).map(
      (section) => ({
        key: section.id,
        label: section.title,
        selected: selectedSectionIds.has(section.id),
        icon: Layers,
        onPress: () =>
          patchFilters({
            sectionIds: toggleSelected(filters.sectionIds, section.id),
          }),
      }),
    ),
  ];
  const filteredSectionRows = filterLabelledOptions(
    sectionRows,
    sheet === "section" ? sheetQuery : "",
  );

  const statusRows: SelectActionRow[] = [
    ...STATUS_OPTIONS.map((status) => ({
      key: status,
      label: t(`task.status.${status}` as TranslationKey),
      selected: filters.statuses.includes(status),
      icon: STATUS_ICON[status],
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
      icon: PRIORITY_ICON[option.value],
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
      icon: ENERGY_ICON[option.value],
      onPress: () =>
        patchFilters({
          energyLevels: toggleSelected(filters.energyLevels, option.value),
        }),
    })),
  ];

  const ownerOptions = useMemo(
    () => ownerFilterOptions(organization, people.data ?? [], userId, t),
    [organization, people.data, userId, t],
  );
  const ownerRows: SelectActionRow[] = ownerOptions.map((option) => ({
    key: option.owner,
    label: option.label,
    selected: option.owner === "all" ? selectedOwners.length === 0 : selectedOwners.includes(option.owner),
    icon: OWNER_TRIGGER_ICONS[option.icon],
    selectionRole: "checkbox",
    ownerGroup: option.group,
    onPress: () => selectOwner(option.owner),
  }));
  const matchingOwnerRows = filterLabelledOptions(
    ownerRows,
    sheet === "owner" ? sheetQuery : "",
  );
  const filteredOwnerRows = matchingOwnerRows.map((row, index) => ({
    ...row,
    separatorAfter: row.ownerGroup !== matchingOwnerRows[index + 1]?.ownerGroup,
  }));

  const sortRows: SelectActionRow[] = TASK_SORT_OPTIONS.map((option) => ({
    key: option.key,
    label: t(option.labelKey),
    selected: filters.sortKeys.includes(option.key),
    icon: SORT_ICON[option.key],
    order: filters.sortKeys.includes(option.key)
      ? filters.sortKeys.indexOf(option.key) + 1
      : undefined,
    onPress: () =>
      patchFilters({
        sortKeys: toggleSelected(filters.sortKeys, option.key),
      }),
  }));

  const sheetConfigs: Record<
    SheetKind,
    { title: string; rows: SelectActionRow[]; action: SheetAction | null }
  > = {
    project: {
      title: t("mobile.filters.project"),
      rows: filteredProjectRows,
      action:
        filters.projectIds.length > 0
          ? {
              label: t("filters.projectAll"),
              onPress: () => patchFilters({ projectIds: [], sectionIds: [] }),
            }
          : null,
    },
    section: {
      title: t("mobile.filters.section"),
      rows: filteredSectionRows,
      action:
        filters.sectionIds.length > 0
          ? {
              label: t("filters.sectionAll"),
              onPress: () => patchFilters({ sectionIds: [] }),
            }
          : null,
    },
    status: {
      title: t("mobile.filters.status"),
      rows: statusRows,
      action: {
        label:
          filters.statuses.length === 0
            ? t("filters.statusDefault")
            : t("filters.statusAll"),
        onPress: () =>
          patchFilters({
            statuses:
              filters.statuses.length === 0 ? DEFAULT_OPEN_STATUSES : [],
          }),
      },
    },
    priority: {
      title: t("mobile.filters.priority"),
      rows: priorityRows,
      action:
        filters.priorities.length > 0
          ? {
              label: t("filters.priorityAll"),
              onPress: () => patchFilters({ priorities: [] }),
            }
          : null,
    },
    energy: {
      title: t("mobile.filters.energy"),
      rows: energyRows,
      action:
        filters.energyLevels.length > 0
          ? {
              label: t("filters.energyAll"),
              onPress: () => patchFilters({ energyLevels: [] }),
            }
          : null,
    },
    owner: {
      title: t("filters.owner.title"),
      rows: filteredOwnerRows,
      action: null,
    },
    sort: {
      title: t("task.sort.label"),
      rows: sortRows,
      action:
        filters.sortKeys.length > 0
          ? {
              label: t("task.sort.clear"),
              onPress: () => patchFilters({ sortKeys: [] }),
            }
          : null,
    },
  };
  const activeSheet = sheet ? sheetConfigs[sheet] : null;
  const activeSheetRows = activeSheet?.rows ?? [];
  const activeSheetAction = activeSheet?.action ?? null;
  const activeSheetTitle = activeSheet?.title ?? "";

  const renderSelectActionItem = useCallback(
    ({ item }: { item: SelectActionRow }) => (
      <SelectActionListItem item={item} />
    ),
    [],
  );

  const filterChips: FilterChipConfig[] = [
    {
      key: "project",
      icon: Folder,
      label: projectLabel(filters.projectIds, projectsById, t),
      selected: filters.projectIds.length > 0,
      onPress: () => openSheet("project"),
    },
    {
      key: "section",
      icon: Layers,
      label: sectionLabel(filters.sectionIds, sectionsById, t),
      selected: filters.sectionIds.length > 0,
      visible: showSectionFilter,
      onPress: () => openSheet("section"),
    },
    {
      key: "status",
      icon: ListFilter,
      label: statusLabel(filters, t),
      selected: !sameStatuses(filters.statuses, DEFAULT_OPEN_STATUSES),
      visible: showStatusFilter,
      onPress: () => openSheet("status"),
    },
    {
      key: "owner",
      icon: OWNER_TRIGGER_ICONS[ownerPresentation.icon],
      label: ownerPresentation.label,
      selected: selectedOwners.length > 0,
      onPress: () => openSheet("owner"),
    },
    {
      key: "label",
      icon: Tag,
      label: labels.label,
      selected: labels.active,
      onPress: () => setLabelSheet("label"),
    },
    {
      key: "context",
      icon: AtSign,
      label: contexts.label,
      selected: contexts.active,
      onPress: () => setLabelSheet("context"),
    },
    {
      key: "priority",
      icon: ChevronsUp,
      label: priorityLabel(filters, t),
      selected: filters.priorities.length > 0,
      onPress: () => openSheet("priority"),
    },
    {
      key: "energy",
      icon: Zap,
      label: energyLabel(filters, t),
      selected: filters.energyLevels.length > 0,
      onPress: () => openSheet("energy"),
    },
  ];

  return (
    <View className="bg-background pt-1.5">
      <View className="flex-row items-center px-4 pb-3">
        <View className="w-[30%] max-w-40 items-start">
          <SpaceSwitcher variant="compact" />
        </View>
        <View className="min-w-0 flex-1 items-center">
          <ListHeaderTitle title={title} />
        </View>
        <View className="w-[30%] max-w-40 items-end">
          <TaskUpdateBell />
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-4 pb-1.5"
      >
        <SortIconButton
          label={sortLabel(filters, t)}
          active={hasTaskSort(filters.sortKeys)}
          onPress={() => openSheet("sort")}
        />
        {filterChips
          .filter((chip) => chip.visible !== false)
          .sort((a, b) => Number(b.selected) - Number(a.selected))
          .map(({ key, label, icon, selected, onPress }) => (
            <SelectChip
              key={key}
              label={label}
              icon={icon}
              active={selected}
              onPress={onPress}
            />
          ))}
      </ScrollView>

      <BottomSheet
        open={sheet !== null}
        onClose={() => {
          setSheet(null);
          setSheetQuery("");
        }}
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
            <Pressable
              onPress={() => {
                setSheet(null);
                setSheetQuery("");
              }}
              hitSlop={8}
            >
              <UiIcon as={X} className="text-muted-foreground" size={22} />
            </Pressable>
          </View>
        </View>
        {(sheet === "project" ||
          sheet === "section" ||
          (sheet === "owner" && organization)) && (
          <View className="border-b border-border px-4 py-3">
            <View className="min-h-11 flex-row items-center rounded-lg border border-border bg-muted px-3">
              <UiIcon as={Search} className="text-muted-foreground" size={16} />
              <TextInput
                value={sheetQuery}
                onChangeText={setSheetQuery}
                placeholder={
                  sheet === "project"
                    ? t("mobile.filters.projectSearchPlaceholder")
                    : sheet === "section"
                      ? t("mobile.filters.sectionSearchPlaceholder")
                      : t("task.owner.members")
                }
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                multiline={false}
                numberOfLines={1}
                scrollEnabled={false}
                className="ml-2 min-w-0 flex-1 text-foreground"
                style={searchInputStyles.standard}
              />
              {sheetQuery.length > 0 ? (
                <Pressable
                  onPress={() => setSheetQuery("")}
                  hitSlop={8}
                  className="ml-2 rounded-full p-1 active:bg-muted"
                >
                  <UiIcon as={X} className="text-muted-foreground" size={16} />
                </Pressable>
              ) : null}
            </View>
          </View>
        )}
        {sheet === "owner" && organization ? (
          <OwnerFilterRosterStatus
            loading={people.isFetching}
            error={people.isError}
            onRetry={() => {
              void people.refetch();
            }}
          />
        ) : null}
        <FlatList
          style={{ flexShrink: 1 }}
          data={activeSheetRows}
          keyExtractor={(item) => item.key}
          renderItem={renderSelectActionItem}
          ListEmptyComponent={
            <View className="px-4 py-6">
              <Text className="text-muted-foreground text-sm text-center">
                {t("mobile.filters.noMatches")}
              </Text>
            </View>
          }
          ItemSeparatorComponent={({
            leadingItem,
          }: {
            leadingItem: SelectActionRow;
          }) => (
            <View
              className={
                sheet === "owner" && leadingItem.separatorAfter
                  ? "my-2 h-px bg-border mx-4"
                  : "h-px bg-border mx-4"
              }
            />
          )}
        />
      </BottomSheet>

      <LabelPickerSheet
        open={labelSheet === "context"}
        kind="context"
        allowManageLabels={false}
        showSearch={false}
        selectedNames={filters.contexts}
        onCommit={(contexts) => patchFilters({ contexts })}
        onClose={() => setLabelSheet(null)}
      />
      <LabelPickerSheet
        open={labelSheet === "label"}
        kind="label"
        allowManageLabels={false}
        showSearch={false}
        selectedNames={filters.labels}
        onCommit={(labels) => patchFilters({ labels })}
        onClose={() => setLabelSheet(null)}
      />
    </View>
  );
});

function OwnerFilterRosterStatus({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  if (loading) return <ActivityIndicator className="py-3" />;
  if (!error) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onRetry}
      className="min-h-11 justify-center px-4 py-3"
    >
      <Text className="text-destructive text-sm">
        {t("spaces.loadFailed")} · {t("spaces.retry")}
      </Text>
    </Pressable>
  );
}
