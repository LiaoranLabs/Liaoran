import type { Task, TaskPriority } from "@liaoran/shared";
import { useLiveQuery } from "@tanstack/react-db";
import {
  AtSign,
  Battery,
  BatteryMedium,
  Bot,
  Check,
  Folder,
  Layers,
  Minus,
  Tag,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { projectsCollection } from "../collections/projects";
import { sectionsCollection } from "../collections/sections";
import { useAgents } from "../lib/use-agents";
import { PRIORITY_OPTIONS } from "../lib/task-filters";
import { AssigneePickerSheet } from "./assignee-picker-sheet";
import { BottomSheet } from "./bottom-sheet";
import { Chip } from "./chip";
import {
  DatePickerRow,
  type RecurrenceRule,
} from "./date-picker-row";
import { LabelPickerSheet } from "./label-picker-sheet";
import { ProjectPickerSheet } from "./project-picker-sheet";
import { SectionPickerSheet } from "./section-picker-sheet";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

interface EnergyOption {
  value: EnergyLevel;
  label: string;
  icon: LucideIcon;
  /** Tone color for the icon when this level is the current one. */
  tone: string;
}

const ENERGY_OPTIONS: EnergyOption[] = [
  { value: "low", label: "Low", icon: Battery, tone: "#94a3b8" },
  { value: "medium", label: "Medium", icon: BatteryMedium, tone: "#8a8f98" },
  { value: "high", label: "High", icon: Zap, tone: "#fbbf24" },
];

export interface TaskMetaRowsProps {
  priority: TaskPriority | null;
  onPriorityChange: (next: TaskPriority | null) => void;

  projectId: string | null;
  onProjectChange: (next: string | null) => void;

  sectionId: string | null;
  onSectionChange: (next: string | null) => void;

  energyLevel: EnergyLevel | null;
  onEnergyChange: (next: EnergyLevel | null) => void;

  dueDate: Date | null;
  onDueDateChange: (next: Date | null) => void;
  /** Row label for the date field. Defaults to "Due". Detail screens
   *  swap this to "Someday" when the task is in someday status so the
   *  row reads as the review-at picker instead of a due-date one. */
  dueLabel?: string;

  recurrence: RecurrenceRule | null;
  onRecurrenceChange: (next: RecurrenceRule | null) => void;

  contexts: string[];
  onContextsChange: (next: string[]) => void;

  labelNames: string[];
  onLabelNamesChange: (next: string[]) => void;

  /** Assignee agent id — when both are supplied an Assignee row renders.
   *  Capture omits these (web's add-task dialog doesn't expose assignee
   *  either; the user assigns from the detail view after creation). */
  assigneeId?: string | null;
  onAssigneeChange?: (next: string | null) => void;
}

/**
 * Shared meta-edit rows for both capture and task detail. Owns the
 * picker sheets internally and exposes a controlled value/onChange per
 * field. The caller decides how to persist (optimistic insert vs.
 * patch on a live row).
 */
export function TaskMetaRows({
  priority,
  onPriorityChange,
  projectId,
  onProjectChange,
  sectionId,
  onSectionChange,
  energyLevel,
  onEnergyChange,
  dueDate,
  onDueDateChange,
  dueLabel = "Due",
  recurrence,
  onRecurrenceChange,
  contexts,
  onContextsChange,
  labelNames,
  onLabelNamesChange,
  assigneeId,
  onAssigneeChange,
}: TaskMetaRowsProps) {
  const [projectSheetOpen, setProjectSheetOpen] = useState(false);
  const [sectionSheetOpen, setSectionSheetOpen] = useState(false);
  const [energySheetOpen, setEnergySheetOpen] = useState(false);
  const [labelSheetOpen, setLabelSheetOpen] = useState(false);
  const [contextSheetOpen, setContextSheetOpen] = useState(false);
  const [assigneeSheetOpen, setAssigneeSheetOpen] = useState(false);

  const showAssignee = onAssigneeChange != null;
  const { data: agents } = useAgents();
  const assigneeName = useMemo(() => {
    if (!showAssignee || assigneeId == null) return null;
    return agents?.find((a) => a.id === assigneeId)?.name ?? "—";
  }, [showAssignee, assigneeId, agents]);

  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
  const { data: allSections } = useLiveQuery((q) =>
    q.from({ section: sectionsCollection }),
  );

  const projectName = useMemo(() => {
    if (projectId == null) return "Inbox (no project)";
    return projects?.find((p) => p.id === projectId)?.name ?? "—";
  }, [projectId, projects]);

  const sectionTitle = useMemo(() => {
    if (sectionId == null) return null;
    return allSections?.find((s) => s.id === sectionId)?.title ?? "—";
  }, [sectionId, allSections]);

  const energyOpt = useMemo(
    () =>
      energyLevel
        ? ENERGY_OPTIONS.find((o) => o.value === energyLevel) ?? null
        : null,
    [energyLevel],
  );

  return (
    <View>
      <View className="px-4 py-3 border-b border-border flex-row flex-wrap gap-2">
        {PRIORITY_OPTIONS.map((p) => (
          <Chip
            key={p.value}
            label={p.label}
            dotColor={p.dotColor}
            active={priority === p.value}
            compact
            onPress={() =>
              onPriorityChange(priority === p.value ? null : p.value)
            }
          />
        ))}
      </View>

      <MetaRow
        icon={Folder}
        label="Project"
        value={projectName}
        onPress={() => setProjectSheetOpen(true)}
      />

      {projectId != null && (
        <MetaRow
          icon={Layers}
          label="Section"
          value={sectionTitle ?? "No section"}
          dim={sectionTitle == null}
          onPress={() => setSectionSheetOpen(true)}
        />
      )}

      <DatePickerRow
        label={dueLabel}
        value={dueDate}
        onChange={onDueDateChange}
        recurrence={recurrence}
        onRecurrenceChange={onRecurrenceChange}
      />

      <MetaRow
        icon={energyOpt?.icon ?? Zap}
        iconColor={energyOpt?.tone}
        label="Energy"
        value={energyOpt?.label ?? "—"}
        dim={energyOpt == null}
        onPress={() => setEnergySheetOpen(true)}
      />

      <MetaRow
        icon={AtSign}
        label="Contexts"
        value={contexts.length > 0 ? contexts.join(", ") : "—"}
        dim={contexts.length === 0}
        onPress={() => setContextSheetOpen(true)}
      />

      <MetaRow
        icon={Tag}
        label="Labels"
        value={labelNames.length > 0 ? labelNames.join(", ") : "—"}
        dim={labelNames.length === 0}
        onPress={() => setLabelSheetOpen(true)}
      />

      {showAssignee && (
        <MetaRow
          icon={Bot}
          label="Assignee"
          value={assigneeName ?? "—"}
          dim={assigneeName == null}
          onPress={() => setAssigneeSheetOpen(true)}
        />
      )}

      <ProjectPickerSheet
        open={projectSheetOpen}
        selectedProjectId={projectId}
        onSelect={(id) => {
          onProjectChange(id);
          // Project change invalidates the current section.
          if (sectionId != null) onSectionChange(null);
        }}
        onClose={() => setProjectSheetOpen(false)}
      />

      <SectionPickerSheet
        open={sectionSheetOpen}
        projectId={projectId}
        selectedSectionId={sectionId}
        onSelect={onSectionChange}
        onClose={() => setSectionSheetOpen(false)}
      />

      <EnergyPickerSheet
        open={energySheetOpen}
        value={energyLevel}
        onSelect={onEnergyChange}
        onClose={() => setEnergySheetOpen(false)}
      />

      <LabelPickerSheet
        open={labelSheetOpen}
        selectedNames={labelNames}
        onCommit={onLabelNamesChange}
        onClose={() => setLabelSheetOpen(false)}
      />

      <LabelPickerSheet
        kind="context"
        open={contextSheetOpen}
        selectedNames={contexts}
        onCommit={onContextsChange}
        onClose={() => setContextSheetOpen(false)}
      />

      {showAssignee && (
        <AssigneePickerSheet
          open={assigneeSheetOpen}
          selectedAgentId={assigneeId ?? null}
          onSelect={(id) => onAssigneeChange?.(id)}
          onClose={() => setAssigneeSheetOpen(false)}
        />
      )}
    </View>
  );
}

interface MetaRowProps {
  icon: LucideIcon;
  /** Override the default muted icon color — useful for tone-coded fields. */
  iconColor?: string;
  label: string;
  value: string;
  dim?: boolean;
  onPress: () => void;
}

/**
 * Single-line meta row. Icon, fixed-width muted label, and the
 * stretched value column. Used for all the tap-to-edit rows so
 * spacing/alignment stays consistent.
 */
function MetaRow({ icon: Icon, iconColor, label, value, dim, onPress }: MetaRowProps) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center px-4 py-3 border-b border-border active:bg-muted/20"
    >
      <Icon color={iconColor ?? "#8a8f98"} size={18} />
      <Text className="text-muted-foreground text-sm ml-3 w-20">{label}</Text>
      <Text
        className={
          dim
            ? "text-muted-foreground text-base flex-1"
            : "text-foreground text-base flex-1"
        }
        numberOfLines={1}
      >
        {value}
      </Text>
    </Pressable>
  );
}

interface EnergyPickerSheetProps {
  open: boolean;
  value: EnergyLevel | null;
  onSelect: (next: EnergyLevel | null) => void;
  onClose: () => void;
}

function EnergyPickerSheet({
  open,
  value,
  onSelect,
  onClose,
}: EnergyPickerSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.5}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-border">
        <Pressable onPress={onClose} hitSlop={8}>
          <X color="#8a8f98" size={22} />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">Energy</Text>
        <View className="w-6" />
      </View>

      <FlatList
        style={{ flexShrink: 1 }}
        data={[null, ...ENERGY_OPTIONS] as (EnergyOption | null)[]}
        keyExtractor={(item) => item?.value ?? "__none__"}
        renderItem={({ item }) => {
          const isSelected = item == null ? value == null : item.value === value;
          const Icon = item?.icon ?? Minus;
          const tone = item?.tone ?? "#8a8f98";
          return (
            <Pressable
              onPress={() => {
                onSelect(item?.value ?? null);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <Icon color={tone} size={18} />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item?.label ?? "No preference"}
              </Text>
              {isSelected && <Check color="#5e6ad2" size={18} />}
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

/** Re-exported so callers don't have to dig into date-picker-row. */
export type { RecurrenceRule } from "./date-picker-row";
