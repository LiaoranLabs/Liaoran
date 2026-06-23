import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useTasks } from "@liaoran/shared/hooks/use-tasks";
import { useLocalSearchParams } from "expo-router";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Folder,
  FolderX,
  Search,
  X,
} from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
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
import { Icon as UiIcon } from "../src/components/ui/icon";
import type { TranslationKey } from "../src/locales";

function toggle<T>(arr: T[], v: T): T[] {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}

type ProjectRow =
  | { kind: "none" }
  | { kind: "project"; id: string; name: string };

function projectRowKey(row: ProjectRow): string {
  if (row.kind === "none") return "__none__";
  return row.id;
}

function projectRowMatches(
  row: ProjectRow,
  projectIds: ProjectFilterSelection,
): boolean {
  if (row.kind === "none") return projectIds.includes("none");
  return projectIds.includes(row.id);
}

function projectRowLabel(
  row: ProjectRow,
  t: (key: TranslationKey) => string,
): string {
  if (row.kind === "none") return t("filters.projectNone");
  return row.name;
}

function projectSummary(
  projectIds: ProjectFilterSelection,
  projects: Array<{ id: string; name: string }> | undefined,
  t: (key: TranslationKey) => string,
): string {
  if (projectIds.length === 0) return t("mobile.filters.project");
  const projectsById = new Map((projects ?? []).map((p) => [p.id, p]));
  const labels = projectIds.map((id) =>
    id === "none"
      ? t("filters.projectNone")
      : (projectsById.get(id)?.name ?? id),
  );
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.slice(0, 2).join(", ")} +${labels.length - 2}`;
}

export default function FilterRoute() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ tab?: string }>();
  // The mobile task filters are shared across Tasks / Today / Calendar.
  // Keep the tab param for route compatibility; useFilters ignores the
  // key beyond API shape.
  const tabKey = typeof params.tab === "string" ? params.tab : "tasks";
  const fallbackRoute =
    tabKey === "today"
      ? "/(tabs)/today"
      : tabKey === "calendar"
        ? "/(tabs)/calendar"
        : "/(tabs)/tasks";

  // Live filter: every change writes straight to the shared store so
  // every task tab updates as the user edits. No Apply needed.
  const [draft, setDraft] = useFilters(tabKey);
  const [mode, setMode] = useState<"main" | "project">("main");

  // Reset to "main" view when the route is opened for a different tab
  // while mounted (very edge-case).
  useEffect(() => {
    setMode("main");
  }, [tabKey]);

  // Filter screen counts statuses across every row (status filter
  // includes "archived") and project picker should list archived
  // projects too — match the original inline query, which read both
  // collections raw.
  const { data: projects } = useProjects(true);
  const { data: allTasks } = useTasks({ kind: "all", includeArchived: true });

  // Per-status counts across the whole task collection. Filter route
  // counts globally (no tab-scoping) — gives a "where the volume is"
  // signal that's useful even when the caller is a date-filtered tab.
  const statusCounts = useMemo(() => {
    const counts: Partial<Record<string, number>> = {};
    for (const t of allTasks ?? []) {
      const group = mobileStatusGroupForStatus(t.status);
      counts[group.id] = (counts[group.id] ?? 0) + 1;
    }
    return counts;
  }, [allTasks]);

  const projectName = projectSummary(draft.projectIds, projects, t);

  function clear() {
    setDraft(DEFAULT_TASK_FILTERS);
  }

  if (mode === "project") {
    const rows: ProjectRow[] = [
      { kind: "none" },
      ...(projects ?? []).map((p) => ({
        kind: "project" as const,
        id: p.id,
        name: p.name,
      })),
    ];
    return (
      <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable
            onPress={() => setMode("main")}
            hitSlop={8}
            accessibilityLabel={t("mobile.filters.editFilters")}
            className="w-24 items-start"
          >
            <UiIcon as={ArrowLeft} className="text-muted-foreground" size={22}  />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">
            {t("mobile.filters.project")}
          </Text>
          <View className="w-24 items-end">
            {draft.projectIds.length > 0 && (
              <Pressable
                onPress={() => setDraft((d) => ({ ...d, projectIds: [] }))}
                hitSlop={8}
              >
                <Text
                  className="text-primary text-sm font-medium"
                  numberOfLines={1}
                >
                  {t("filters.projectAll")}
                </Text>
              </Pressable>
            )}
          </View>
        </View>

        <FlatList
          data={rows}
          keyExtractor={projectRowKey}
          renderItem={({ item }) => {
            const selected = projectRowMatches(item, draft.projectIds);
            const Icon = item.kind === "none" ? FolderX : Folder;
            return (
              <Pressable
                onPress={() => {
                  setDraft((d) => {
                    const id = item.kind === "none" ? "none" : item.id;
                    return {
                      ...d,
                      projectIds: toggle(d.projectIds, id),
                    };
                  });
                }}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                <UiIcon as={Icon} className="text-muted-foreground" size={18}  />
                <Text className="text-foreground text-base ml-3 flex-1">
                  {projectRowLabel(item, t)}
                </Text>
                {selected && <UiIcon as={Check} className="text-primary" size={18}  />}
              </Pressable>
            );
          }}
          ItemSeparatorComponent={() => (
            <View className="h-px bg-border mx-4" />
          )}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={["bottom"]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1 }}
      >
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable
            onPress={() => safeBack(fallbackRoute)}
            hitSlop={8}
            accessibilityLabel={t("mobile.common.close")}
          >
            <UiIcon as={X} className="text-muted-foreground" size={22}  />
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
                    setDraft((d) => ({
                      ...d,
                      statuses: toggleMobileStatusGroup(d.statuses, group),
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
              onPress={() => setMode("project")}
              className="flex-row items-center justify-between bg-secondary rounded-md px-3 py-3"
            >
              <Text className="text-foreground text-base">{projectName}</Text>
              <UiIcon as={ChevronRight} className="text-muted-foreground" size={18}  />
            </Pressable>
          </View>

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
                    setDraft((d) => ({
                      ...d,
                      priorities: toggle(d.priorities, p.value),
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
              <UiIcon as={Search} className="text-muted-foreground" size={16}  />
              <TextInput
                value={draft.search}
                onChangeText={(s) => setDraft((d) => ({ ...d, search: s }))}
                placeholder={t("mobile.filters.searchPlaceholder")}
                className="flex-1 text-foreground ml-2"
                returnKeyType="done"
                onSubmitEditing={() => safeBack(fallbackRoute)}
                // RN's TextInput has font-derived padding on both
                // platforms; explicit fontSize+lineHeight + zeroed
                // padding/margin gives the bounding box a single,
                // predictable 20pt vertical extent. items-center on
                // the row then aligns it precisely with the 16pt icon.
                style={{
                  fontSize: 16,
                  lineHeight: 20,
                  padding: 0,
                  margin: 0,
                  textAlignVertical: "center",
                  includeFontPadding: false,
                }}
              />
              {draft.search.length > 0 && (
                <Pressable
                  onPress={() => setDraft((d) => ({ ...d, search: "" }))}
                  hitSlop={8}
                >
                  <UiIcon as={X} className="text-muted-foreground" size={16}  />
                </Pressable>
              )}
            </View>
          </View>
        </ScrollView>

        <View className="flex-row items-center justify-center px-4 py-3 border-t border-border">
          <Pressable
            onPress={clear}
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
}
