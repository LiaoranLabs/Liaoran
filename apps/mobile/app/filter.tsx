import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { useLocalSearchParams } from "expo-router";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Folder,
  FolderX,
  Layers,
  Search,
  type LucideIcon,
  X,
} from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Chip } from "../src/components/chip";
import {
  DEFAULT_TASK_FILTERS,
  PRIORITY_OPTIONS,
  type ProjectFilterSelection,
  type SectionFilterSelection,
  type TaskFilters,
} from "../src/lib/task-filters";
import { useI18n } from "../src/lib/i18n";
import { safeBack } from "../src/lib/navigation";
import {
  MOBILE_STATUS_GROUPS,
  mobileStatusGroupForStatus,
  toggleMobileStatusGroup,
} from "../src/lib/mobile-status-groups";
import { useFilters } from "../src/stores/filter-store";
import {
  PRIORITY_CLASSES,
  PRIORITY_DOT_CLASSES,
  TASK_STATUS_CLASSES,
} from "../src/styles/themes/classes";
import { searchInputStyles } from "../src/styles/search-input";
import { Icon as UiIcon } from "../src/components/ui/icon";
import type { TranslationKey } from "../src/locales";
import {
  FILTER_NONE_ID,
  filterSectionsForProjectFilter,
  getSectionFilterProjectId,
  reconcileSectionIdsForProjectFilter,
  shouldShowSectionFilter,
} from "@liaoran/shared";
import { useSections } from "../src/hooks/use-sections";
import { filterOptionsByLabel } from "../src/lib/filter-options";

function toggle<T>(arr: T[], v: T): T[] {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}

type SectionOption = { id: string; projectId: string; title: string };
type SetTaskFilters = (
  next: TaskFilters | ((current: TaskFilters) => TaskFilters),
) => void;

const EMPTY_SECTION_OPTIONS: SectionOption[] = [];

interface PickerRow {
  key: string;
  label: string;
  selected: boolean;
  icon: LucideIcon;
}

function projectSummary(
  projectIds: ProjectFilterSelection,
  projects: Array<{ id: string; name: string }> | undefined,
  t: (key: TranslationKey) => string,
): string {
  if (projectIds.length === 0) return t("mobile.filters.project");
  const projectsById = new Map((projects ?? []).map((p) => [p.id, p]));
  const labels = projectIds.map((id) =>
    id === FILTER_NONE_ID
      ? t("filters.projectNone")
      : (projectsById.get(id)?.name ?? id),
  );
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

function sectionSummary(
  sectionIds: SectionFilterSelection,
  sections: Array<{ id: string; title: string }> | undefined,
  t: (key: TranslationKey) => string,
): string {
  if (sectionIds.length === 0) return t("mobile.filters.section");
  const sectionsById = new Map(
    (sections ?? []).map((section) => [section.id, section]),
  );
  const labels = sectionIds.map((id) =>
    id === FILTER_NONE_ID
      ? t("filters.sectionNone")
      : (sectionsById.get(id)?.title ?? id),
  );
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

function ListSeparator() {
  return <View className="h-px bg-border mx-4" />;
}

function pickerRowKey(row: PickerRow): string {
  return row.key;
}

interface PickerSearchHeaderProps {
  query: string;
  placeholderKey: TranslationKey;
  onQueryChange: (query: string) => void;
}

const PickerSearchHeader = memo(function PickerSearchHeader({
  query,
  placeholderKey,
  onQueryChange,
}: PickerSearchHeaderProps) {
  const { t } = useI18n();
  const clearQuery = useCallback(() => {
    onQueryChange("");
  }, [onQueryChange]);

  return (
    <View className="border-b border-border px-4 py-3">
      <View className="min-h-11 flex-row items-center rounded-lg border border-border bg-muted/15 px-3">
        <UiIcon as={Search} className="text-muted-foreground" size={16} />
        <TextInput
          value={query}
          onChangeText={onQueryChange}
          placeholder={t(placeholderKey)}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          multiline={false}
          numberOfLines={1}
          scrollEnabled={false}
          className="ml-2 min-w-0 flex-1 text-foreground"
          style={searchInputStyles.standard}
        />
        {query.length > 0 ? (
          <Pressable
            onPress={clearQuery}
            hitSlop={8}
            className="ml-2 rounded-full p-1 active:bg-muted/30"
          >
            <UiIcon as={X} className="text-muted-foreground" size={16} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
});

function PickerEmptyState() {
  const { t } = useI18n();

  return (
    <View className="px-4 py-6">
      <Text className="text-muted-foreground text-sm text-center">
        {t("mobile.filters.noMatches")}
      </Text>
    </View>
  );
}

interface PickerRowItemProps {
  item: PickerRow;
  onPress: (key: string) => void;
}

const PickerRowItem = memo(function PickerRowItem({
  item,
  onPress,
}: PickerRowItemProps) {
  const handlePress = useCallback(() => {
    onPress(item.key);
  }, [item, onPress]);

  return (
    <Pressable
      onPress={handlePress}
      className="flex-row items-center px-4 py-3 active:bg-muted/20"
    >
      <UiIcon as={item.icon} className="text-muted-foreground" size={18} />
      <Text className="text-foreground text-base ml-3 flex-1">
        {item.label}
      </Text>
      {item.selected && (
        <UiIcon as={Check} className="text-primary" size={18} />
      )}
    </Pressable>
  );
});

interface PickerScreenProps {
  titleKey: TranslationKey;
  clearLabelKey: TranslationKey;
  searchPlaceholderKey: TranslationKey;
  rows: PickerRow[];
  hasSelection: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onBack: () => void;
  onClear: () => void;
  onRowPress: (key: string) => void;
}

const PickerScreen = memo(function PickerScreen({
  titleKey,
  clearLabelKey,
  searchPlaceholderKey,
  rows,
  hasSelection,
  query,
  onQueryChange,
  onBack,
  onClear,
  onRowPress,
}: PickerScreenProps) {
  const { t } = useI18n();
  const filteredRows = useMemo(
    () => filterOptionsByLabel(rows, query, (row) => row.label),
    [query, rows],
  );
  const renderItem = useCallback(
    ({ item }: { item: PickerRow }) => (
      <PickerRowItem item={item} onPress={onRowPress} />
    ),
    [onRowPress],
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable
          onPress={onBack}
          hitSlop={8}
          accessibilityLabel={t("mobile.filters.editFilters")}
          className="w-24 items-start"
        >
          <UiIcon as={ArrowLeft} className="text-muted-foreground" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t(titleKey)}
        </Text>
        <View className="w-24 items-end">
          {hasSelection && (
            <Pressable onPress={onClear} hitSlop={8}>
              <Text className="text-primary text-sm font-medium" numberOfLines={1}>
                {t(clearLabelKey)}
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      <FlatList
        data={filteredRows}
        keyExtractor={pickerRowKey}
        ListHeaderComponent={
          <PickerSearchHeader
            query={query}
            placeholderKey={searchPlaceholderKey}
            onQueryChange={onQueryChange}
          />
        }
        ListEmptyComponent={PickerEmptyState}
        renderItem={renderItem}
        ItemSeparatorComponent={ListSeparator}
      />
    </SafeAreaView>
  );
});

interface MainFilterScreenProps {
  fallbackRoute: string;
  draft: TaskFilters;
  statusCounts: Partial<Record<string, number>>;
  projectName: string;
  sectionName: string;
  showSectionFilter: boolean;
  onFiltersChange: SetTaskFilters;
  onClear: () => void;
  onOpenProject: () => void;
  onOpenSection: () => void;
}

const MainFilterScreen = memo(function MainFilterScreen({
  fallbackRoute,
  draft,
  statusCounts,
  projectName,
  sectionName,
  showSectionFilter,
  onFiltersChange,
  onClear,
  onOpenProject,
  onOpenSection,
}: MainFilterScreenProps) {
  const { t } = useI18n();
  const close = useCallback(() => {
    safeBack(fallbackRoute);
  }, [fallbackRoute]);
  const changeSearch = useCallback(
    (search: string) => {
      onFiltersChange((current) => ({ ...current, search }));
    },
    [onFiltersChange],
  );
  const clearSearch = useCallback(() => {
    onFiltersChange((current) => ({ ...current, search: "" }));
  }, [onFiltersChange]);
  const searchPlaceholder =
    Platform.OS === "web"
      ? t("mobile.filters.searchPlaceholder")
      : t("mobile.filters.search");

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable
            onPress={close}
            hitSlop={8}
            accessibilityLabel={t("mobile.common.close")}
          >
            <UiIcon as={X} className="text-muted-foreground" size={22} />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">
            {t("mobile.filters.title")}
          </Text>
          <View className="w-6" />
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerClassName="px-4 py-4 gap-6"
          keyboardShouldPersistTaps="handled"
        >
          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              {t("mobile.filters.status")}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {MOBILE_STATUS_GROUPS.map((group) => (
                <Chip
                  key={group.id}
                  label={t(group.labelKey)}
                  count={statusCounts[group.id] ?? 0}
                  active={group.statuses.every((status) =>
                    draft.statuses.includes(status),
                  )}
                  activeClasses={TASK_STATUS_CLASSES[group.defaultStatus]}
                  onPress={() =>
                    onFiltersChange((current) => ({
                      ...current,
                      statuses: toggleMobileStatusGroup(
                        current.statuses,
                        group,
                      ),
                    }))
                  }
                />
              ))}
            </View>
            {draft.statuses.length === 0 && (
              <Text className="text-muted-foreground text-xs">
                {t("mobile.filters.noStatusHint")}
              </Text>
            )}
          </View>

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              {t("mobile.filters.project")}
            </Text>
            <Pressable
              onPress={onOpenProject}
              className="flex-row items-center justify-between bg-secondary rounded-md px-3 py-3"
            >
              <Text className="text-foreground text-base">{projectName}</Text>
              <UiIcon
                as={ChevronRight}
                className="text-muted-foreground"
                size={18}
              />
            </Pressable>
          </View>

          {showSectionFilter && (
            <View className="gap-2">
              <Text className="text-muted-foreground text-xs uppercase tracking-wide">
                {t("mobile.filters.section")}
              </Text>
              <Pressable
                onPress={onOpenSection}
                className="flex-row items-center justify-between bg-secondary rounded-md px-3 py-3"
              >
                <Text className="text-foreground text-base">{sectionName}</Text>
                <UiIcon
                  as={ChevronRight}
                  className="text-muted-foreground"
                  size={18}
                />
              </Pressable>
            </View>
          )}

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              {t("mobile.filters.priority")}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {PRIORITY_OPTIONS.map((p) => (
                <Chip
                  key={p.value}
                  label={t(p.labelKey)}
                  dotClassName={PRIORITY_DOT_CLASSES[p.value]}
                  active={draft.priorities.includes(p.value)}
                  activeClasses={PRIORITY_CLASSES[p.value]}
                  onPress={() =>
                    onFiltersChange((current) => ({
                      ...current,
                      priorities: toggle(current.priorities, p.value),
                    }))
                  }
                />
              ))}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-muted-foreground text-xs uppercase tracking-wide">
              {t("mobile.filters.search")}
            </Text>
            <View className="flex-row items-center bg-secondary rounded-md px-3 py-2.5">
              <UiIcon as={Search} className="text-muted-foreground" size={16} />
              <TextInput
                value={draft.search}
                onChangeText={changeSearch}
                placeholder={searchPlaceholder}
                className="ml-2 min-w-0 flex-1 text-foreground"
                returnKeyType="done"
                multiline={false}
                numberOfLines={1}
                scrollEnabled={false}
                onSubmitEditing={close}
                style={searchInputStyles.compact}
              />
              {draft.search.length > 0 && (
                <Pressable onPress={clearSearch} hitSlop={8}>
                  <UiIcon as={X} className="text-muted-foreground" size={16} />
                </Pressable>
              )}
            </View>
          </View>
        </ScrollView>

        <View className="flex-row items-center justify-center px-4 py-3 border-t border-border">
          <Pressable
            onPress={onClear}
            className="items-center justify-center rounded-md px-6 py-2 active:bg-muted/20"
          >
            <Text className="text-muted-foreground text-base font-medium">
              {t("mobile.filters.resetToDefault")}
            </Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
});

export default function FilterRoute() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ tab?: string }>();
  const tabKey = typeof params.tab === "string" ? params.tab : "tasks";
  const fallbackRoute =
    tabKey === "today"
      ? "/(tabs)/today"
      : tabKey === "calendar"
        ? "/(tabs)/calendar"
        : "/(tabs)/tasks";

  const [draft, setDraft] = useFilters(tabKey);
  const [mode, setMode] = useState<"main" | "project" | "section">("main");
  const [subQuery, setSubQuery] = useState("");

  const { data: projects } = useProjects(true);
  const sectionFilterProjectId = getSectionFilterProjectId(draft.projectIds);
  const { data: sectionsData } = useSections(sectionFilterProjectId, {
    includeArchived: true,
  });
  const sections = sectionsData ?? EMPTY_SECTION_OPTIONS;
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });

  const statusCounts = useMemo(() => {
    const counts: Partial<Record<string, number>> = {};
    for (const t of allTasks ?? []) {
      const group = mobileStatusGroupForStatus(t.status);
      counts[group.id] = (counts[group.id] ?? 0) + 1;
    }
    return counts;
  }, [allTasks]);

  const projectName = projectSummary(draft.projectIds, projects, t);
  const sectionName = sectionSummary(draft.sectionIds, sections, t);
  const showSectionFilter = shouldShowSectionFilter(draft.projectIds);
  const projectRows = useMemo<PickerRow[]>(
    () => [
      {
        key: FILTER_NONE_ID,
        label: t("filters.projectNone"),
        selected: draft.projectIds.includes(FILTER_NONE_ID),
        icon: FolderX,
      },
      ...(projects ?? []).map((project) => ({
        key: project.id,
        label: project.name,
        selected: draft.projectIds.includes(project.id),
        icon: Folder,
      })),
    ],
    [draft.projectIds, projects, t],
  );
  const sectionRows = useMemo<PickerRow[]>(
    () => [
      {
        key: FILTER_NONE_ID,
        label: t("filters.sectionNone"),
        selected: draft.sectionIds.includes(FILTER_NONE_ID),
        icon: Layers,
      },
      ...filterSectionsForProjectFilter(sections, draft.projectIds).map(
        (section) => ({
          key: section.id,
          label: section.title,
          selected: draft.sectionIds.includes(section.id),
          icon: Layers,
        }),
      ),
    ],
    [draft.projectIds, draft.sectionIds, sections, t],
  );

  const clear = useCallback(() => {
    setDraft(DEFAULT_TASK_FILTERS);
  }, [setDraft]);

  const closeSubFilter = useCallback(() => {
    setSubQuery("");
    setMode("main");
  }, []);

  const openProjectFilter = useCallback(() => {
    setSubQuery("");
    setMode("project");
  }, []);

  const openSectionFilter = useCallback(() => {
    setSubQuery("");
    setMode("section");
  }, []);

  const clearProjectFilter = useCallback(() => {
    setDraft((current) => ({
      ...current,
      projectIds: [],
      sectionIds: [],
    }));
  }, [setDraft]);

  const clearSectionFilter = useCallback(() => {
    setDraft((current) => ({ ...current, sectionIds: [] }));
  }, [setDraft]);

  const handleProjectPress = useCallback(
    (id: string) => {
      setDraft((current) => {
        const projectIds = toggle(current.projectIds, id);
        return {
          ...current,
          projectIds,
          sectionIds: reconcileSectionIdsForProjectFilter(
            current.sectionIds,
            sections,
            projectIds,
          ),
        };
      });
    },
    [sections, setDraft],
  );

  const handleSectionPress = useCallback(
    (id: string) => {
      setDraft((current) => {
        return {
          ...current,
          sectionIds: toggle(current.sectionIds, id),
        };
      });
    },
    [setDraft],
  );

  if (mode === "project") {
    return (
      <PickerScreen
        titleKey="mobile.filters.project"
        clearLabelKey="filters.projectAll"
        searchPlaceholderKey="mobile.filters.projectSearchPlaceholder"
        rows={projectRows}
        hasSelection={draft.projectIds.length > 0}
        query={subQuery}
        onQueryChange={setSubQuery}
        onBack={closeSubFilter}
        onClear={clearProjectFilter}
        onRowPress={handleProjectPress}
      />
    );
  }

  if (mode === "section" && showSectionFilter) {
    return (
      <PickerScreen
        titleKey="mobile.filters.section"
        clearLabelKey="filters.sectionAll"
        searchPlaceholderKey="mobile.filters.sectionSearchPlaceholder"
        rows={sectionRows}
        hasSelection={draft.sectionIds.length > 0}
        query={subQuery}
        onQueryChange={setSubQuery}
        onBack={closeSubFilter}
        onClear={clearSectionFilter}
        onRowPress={handleSectionPress}
      />
    );
  }

  return (
    <MainFilterScreen
      fallbackRoute={fallbackRoute}
      draft={draft}
      statusCounts={statusCounts}
      projectName={projectName}
      sectionName={sectionName}
      showSectionFilter={showSectionFilter}
      onFiltersChange={setDraft}
      onClear={clear}
      onOpenProject={openProjectFilter}
      onOpenSection={openSectionFilter}
    />
  );
}
