import { useLiveQuery } from "@tanstack/react-db";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  Folder,
  Globe,
  Inbox,
  Layers,
  Moon,
  Search,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  FlatList,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { projectsCollection } from "../collections/projects";
import {
  DEFAULT_TASK_FILTERS,
  PRIORITY_OPTIONS,
  STATUS_PRESETS,
  findStatusPreset,
  sameStatuses,
  type ProjectFilterValue,
  type TaskFilters,
} from "../lib/task-filters";
import { BottomSheet } from "./bottom-sheet";

// Sheet UI owns the visual presentation (icons, layout). Pure logic
// — types, presets data, matchers, summarize — lives in lib/task-filters.ts
// so the three tab screens can share it without pulling in this module.
const STATUS_PRESET_ICONS: Record<string, LucideIcon> = {
  "all-open": Layers,
  inbox: Inbox,
  actionable: Zap,
  waiting: Clock,
  someday: Moon,
  done: Check,
};

function toggle<T>(arr: T[], v: T): T[] {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}

// Linear-style ghost chip. Outlined when inactive, subtle primary tint
// when selected. Accepts either an icon or a colored dot prefix.
function FilterChip({
  label,
  icon: Icon,
  dotColor,
  active,
  onPress,
}: {
  label: string;
  icon?: LucideIcon;
  dotColor?: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      className={
        active
          ? "flex-row items-center gap-1.5 rounded-full border border-primary/60 bg-primary/15 px-3 py-2 active:opacity-80"
          : "flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 py-2 active:bg-muted/20"
      }
    >
      {dotColor && (
        <View
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: dotColor,
          }}
        />
      )}
      {Icon && <Icon size={14} color={active ? "#5e6ad2" : "#8a8f98"} />}
      <Text
        className={
          active
            ? "text-sm font-medium text-primary"
            : "text-sm text-foreground"
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

type ProjectRow =
  | { kind: "all" }
  | { kind: "none" }
  | { kind: "project"; id: string; name: string };

function projectRowKey(row: ProjectRow): string {
  if (row.kind === "all") return "__all__";
  if (row.kind === "none") return "__none__";
  return row.id;
}

function projectRowValue(row: ProjectRow): ProjectFilterValue {
  if (row.kind === "all") return undefined;
  if (row.kind === "none") return null;
  return row.id;
}

function projectRowMatches(
  row: ProjectRow,
  value: ProjectFilterValue,
): boolean {
  if (row.kind === "all") return value === undefined;
  if (row.kind === "none") return value === null;
  return value === row.id;
}

function projectRowLabel(row: ProjectRow): string {
  if (row.kind === "all") return "All projects";
  if (row.kind === "none") return "No project";
  return row.name;
}

interface TaskFilterSheetProps {
  open: boolean;
  value: TaskFilters;
  onApply: (next: TaskFilters) => void;
  onClose: () => void;
}

export function TaskFilterSheet({
  open,
  value,
  onApply,
  onClose,
}: TaskFilterSheetProps) {
  const [draft, setDraft] = useState<TaskFilters>(value);
  // "main" = filter axes; "project" = inline project picker. gorhom
  // modals are mutually exclusive (can't visually stack), so instead of
  // opening a nested sheet we swap the sheet's body content. The sheet
  // itself stays mounted at its snap point.
  const [mode, setMode] = useState<"main" | "project">("main");

  // Re-seed the draft + reset to main view whenever the sheet (re)opens.
  useEffect(() => {
    if (open) {
      setDraft(value);
      setMode("main");
    }
  }, [open, value]);

  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );

  const projectName =
    draft.project === undefined
      ? "All projects"
      : draft.project === null
        ? "No project"
        : (projects?.find((p) => p.id === draft.project)?.name ?? "Project");

  function clear() {
    setDraft(DEFAULT_TASK_FILTERS);
  }

  function apply() {
    onApply(draft);
    onClose();
  }

  if (mode === "project") {
    const rows: ProjectRow[] = [
      { kind: "all" },
      { kind: "none" },
      ...(projects ?? []).map((p) => ({
        kind: "project" as const,
        id: p.id,
        name: p.name,
      })),
    ];
    return (
      <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.8}>
        <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
          <Pressable
            onPress={() => setMode("main")}
            hitSlop={8}
            accessibilityLabel="Back to filters"
          >
            <ArrowLeft color="#8a8f98" size={22} />
          </Pressable>
          <Text className="text-foreground text-base font-semibold">
            Project
          </Text>
          <View className="w-6" />
        </View>

        <FlatList
          style={{ flexShrink: 1 }}
          data={rows}
          keyExtractor={projectRowKey}
          renderItem={({ item }) => {
            const selected = projectRowMatches(item, draft.project);
            const Icon =
              item.kind === "all"
                ? Globe
                : item.kind === "none"
                  ? Inbox
                  : Folder;
            return (
              <Pressable
                onPress={() => {
                  setDraft((d) => ({ ...d, project: projectRowValue(item) }));
                  setMode("main");
                }}
                className="flex-row items-center px-4 py-3 active:bg-muted/20"
              >
                <Icon color="#8a8f98" size={18} />
                <Text className="text-foreground text-base ml-3 flex-1">
                  {projectRowLabel(item)}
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

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.8}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8} accessibilityLabel="Close">
          <X color="#8a8f98" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Filter</Text>
        <View className="w-6" />
      </View>

      <ScrollView
        style={{ flexShrink: 1 }}
        contentContainerClassName="px-4 py-4 gap-6"
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2">
          <Text className="text-muted-foreground text-xs uppercase tracking-wide">
            Status
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {STATUS_PRESETS.map((p) => (
              <FilterChip
                key={p.id}
                label={p.label}
                icon={STATUS_PRESET_ICONS[p.id]}
                active={sameStatuses(p.statuses, draft.statuses)}
                onPress={() =>
                  setDraft((d) => ({ ...d, statuses: p.statuses }))
                }
              />
            ))}
          </View>
          {findStatusPreset(draft.statuses) === undefined && (
            <Text className="text-muted-foreground text-xs">
              Custom selection: {draft.statuses.join(", ")}
            </Text>
          )}
        </View>

        <View className="gap-2">
          <Text className="text-muted-foreground text-xs uppercase tracking-wide">
            Project
          </Text>
          <Pressable
            onPress={() => setMode("project")}
            className="flex-row items-center justify-between bg-secondary rounded-md px-3 py-3"
          >
            <Text className="text-foreground text-base">{projectName}</Text>
            <ChevronRight color="#8a8f98" size={18} />
          </Pressable>
        </View>

        <View className="gap-2">
          <Text className="text-muted-foreground text-xs uppercase tracking-wide">
            Priority
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {PRIORITY_OPTIONS.map((p) => (
              <FilterChip
                key={p.value}
                label={p.label}
                dotColor={p.dotColor}
                active={draft.priorities.includes(p.value)}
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
            Search
          </Text>
          <View className="flex-row items-center bg-secondary rounded-md px-3 py-2">
            <Search color="#8a8f98" size={16} />
            <TextInput
              value={draft.search}
              onChangeText={(s) =>
                setDraft((d) => ({ ...d, search: s }))
              }
              placeholder="Title or description"
              placeholderTextColor="#8a8f98"
              className="flex-1 text-foreground text-base ml-2"
              returnKeyType="search"
              onSubmitEditing={apply}
            />
            {draft.search.length > 0 && (
              <Pressable
                onPress={() => setDraft((d) => ({ ...d, search: "" }))}
                hitSlop={8}
              >
                <X color="#8a8f98" size={16} />
              </Pressable>
            )}
          </View>
        </View>
      </ScrollView>

      <View className="flex-row items-center gap-3 px-4 py-3 border-t border-border">
        <Pressable
          onPress={clear}
          className="flex-1 items-center justify-center bg-secondary rounded-md py-3"
        >
          <Text className="text-secondary-foreground text-base font-medium">
            Clear
          </Text>
        </Pressable>
        <Pressable
          onPress={apply}
          className="flex-1 items-center justify-center bg-primary rounded-md py-3"
        >
          <Text className="text-primary-foreground text-base font-medium">
            Apply
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}
