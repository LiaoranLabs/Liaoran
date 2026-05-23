// Todoist-style compact meta surface for capture and task detail.
// Core scheduling chips stay first; labels and contexts can either
// share that strip or move to their own row for add-task rhythm.
import type { Task, TaskPriority } from "@liaoran/shared";
import { resolveChipHex } from "@liaoran/shared";
import { useLabels } from "@liaoran/shared/hooks/use-labels";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";
import { RECURRENCE_LABELS } from "@liaoran/shared/task-input/parse-task-input";
import {
  AtSign,
  Battery,
  BatteryMedium,
  Bot,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Folder,
  Layers,
  Minus,
  Plus,
  RotateCw,
  Tag,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo, useState, type ReactNode } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useAgents } from "../lib/use-agents";
import { AssigneePickerSheet } from "./assignee-picker-sheet";
import { BottomSheet } from "./bottom-sheet";
import { DateSheet, type RecurrenceRule } from "./date-sheet";
import { LabelPickerSheet } from "./label-picker-sheet";
import { PriorityPickerSheet } from "./priority-picker-sheet";
import { ProjectPickerSheet } from "./project-picker-sheet";
import { SectionPickerSheet } from "./section-picker-sheet";
import { Icon as UiIcon } from "./ui/icon";
import { cn } from "../lib/utils";
import {
  ENERGY_CLASSES,
  PRIORITY_CLASSES,
  type TokenClassNames,
} from "../styles/themes/classes";

type EnergyLevel = NonNullable<Task["energyLevel"]>;

interface EnergyOption {
  value: EnergyLevel;
  label: string;
  icon: LucideIcon;
  classes: TokenClassNames;
}

const ENERGY_OPTIONS: EnergyOption[] = [
  { value: "low", label: "Low", icon: Battery, classes: ENERGY_CLASSES.low },
  { value: "medium", label: "Medium", icon: BatteryMedium, classes: ENERGY_CLASSES.medium },
  { value: "high", label: "High", icon: Zap, classes: ENERGY_CLASSES.high },
];

const PRIORITY_ICON: Record<
  TaskPriority,
  { icon: LucideIcon; classes: TokenClassNames; label: string }
> = {
  urgent: { icon: ChevronsUp, classes: PRIORITY_CLASSES.urgent, label: "Urgent" },
  high: { icon: ChevronUp, classes: PRIORITY_CLASSES.high, label: "High" },
  medium: { icon: Minus, classes: PRIORITY_CLASSES.medium, label: "Medium" },
  low: { icon: ChevronDown, classes: PRIORITY_CLASSES.low, label: "Low" },
};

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

  /** Assignee row appears only when both are supplied. */
  assigneeId?: string | null;
  onAssigneeChange?: (next: string | null) => void;

  /** Extra task-scope action chips rendered alongside the primary meta chips. */
  extraChips?: ReactNode;

  /** Move labels and contexts into their own chip row for capture-style forms. */
  splitLabelContextRow?: boolean;
}

interface MetaChipProps {
  icon: LucideIcon;
  iconColor?: string;
  label: string;
  /** Faded styling for placeholder chips ("Add date", "Inbox"). */
  placeholder?: boolean;
  /** Tinted background, e.g. due-date highlight or label color. */
  bg?: string;
  /** Tinted border + text color. */
  tone?: string;
  tokenClasses?: TokenClassNames;
  onPress: () => void;
  onClear?: () => void;
}

function MetaChip({
  icon,
  iconColor,
  label,
  placeholder,
  bg,
  tone,
  tokenClasses,
  onPress,
  onClear,
}: MetaChipProps) {
  const textClassName = placeholder ? "text-muted-foreground" : "text-foreground";
  return (
    <Pressable
      onPress={onPress}
      className={cn(
        "min-h-11 flex-row items-center gap-2 rounded-full border px-4 py-2.5 active:opacity-70",
        tokenClasses
          ? `${tokenClasses.bg} ${tokenClasses.border}`
          : placeholder
            ? "border-border bg-transparent"
            : "border-border bg-card",
      )}
      style={
        tokenClasses || (!tone && !bg)
          ? undefined
          : {
              borderColor: tone,
              backgroundColor: bg,
            }
      }
    >
      <UiIcon
        as={icon}
        className={tokenClasses?.text ?? textClassName}
        color={tokenClasses || !iconColor ? undefined : iconColor}
        size={17}
      />
      <Text
        className={cn("text-base", tokenClasses?.text ?? textClassName)}
        style={tokenClasses || !tone ? undefined : { color: tone }}
      >
        {label}
      </Text>
      {onClear && (
        <Pressable onPress={onClear} hitSlop={8}>
          <UiIcon
            as={X}
            className={tokenClasses?.text ?? textClassName}
            color={tokenClasses || !tone ? undefined : tone}
            size={16}
          />
        </Pressable>
      )}
    </Pressable>
  );
}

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
  extraChips,
  splitLabelContextRow,
}: TaskMetaRowsProps) {
  const [dateOpen, setDateOpen] = useState(false);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [energyOpen, setEnergyOpen] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [assigneeOpen, setAssigneeOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const showAssignee = onAssigneeChange != null;
  const { data: agents } = useAgents();
  const assigneeName = useMemo(() => {
    if (!showAssignee || assigneeId == null) return null;
    return agents?.find((a) => a.id === assigneeId)?.name ?? "—";
  }, [showAssignee, assigneeId, agents]);

  // Live data for the chip-row name + color lookups:
  //   • projects: name resolution for the bound projectId (include
  //     archived so an archived project still renders its name).
  //   • sections: name resolution for the bound sectionId. Scoped to
  //     the current project — includeArchived so a task that lives
  //     in a since-archived section still shows the right title.
  //   • labels: color lookup keyed by name; not project-scoped because
  //     a task may carry global labels alongside project labels.
  const { data: projects } = useProjects(true);
  const { data: allSections } = useSections(projectId, { includeArchived: true });
  const { data: allLabels } = useLabels(undefined);
  const labelColorByName = useMemo(() => {
    const map = new Map<string, string | null | undefined>();
    for (const l of allLabels ?? []) map.set(l.name, l.color);
    return map;
  }, [allLabels]);

  const projectName =
    projectId == null
      ? "Inbox"
      : projects?.find((p) => p.id === projectId)?.name ?? "—";
  const sectionTitle =
    sectionId == null
      ? null
      : allSections?.find((s) => s.id === sectionId)?.title ?? "—";
  const energyOpt = energyLevel
    ? ENERGY_OPTIONS.find((o) => o.value === energyLevel) ?? null
    : null;

  const dueChipLabel =
    dueDate != null ? formatChipDate(dueDate) : `Add ${dueLabel.toLowerCase()}`;
  const priorityChip = priority ? PRIORITY_ICON[priority] : null;
  const recurrenceChip = recurrence ? (
    <MetaChip
      icon={RotateCw}
      tokenClasses={{
        text: "text-recurrence-foreground",
        bg: "bg-recurrence",
        border: "border-recurrence-border",
      }}
      label={RECURRENCE_LABELS[recurrence]}
      onPress={() => setDateOpen(true)}
      onClear={() => onRecurrenceChange(null)}
    />
  ) : null;
  const priorityEnergyChips = (
    <>
      <MetaChip
        icon={priorityChip?.icon ?? Minus}
        tokenClasses={priorityChip?.classes}
        label={priorityChip?.label ?? "Priority"}
        placeholder={priority == null}
        onPress={() => setPriorityOpen(true)}
        onClear={priority ? () => onPriorityChange(null) : undefined}
      />
      <MetaChip
        icon={energyOpt?.icon ?? Zap}
        tokenClasses={energyOpt?.classes}
        label={energyOpt?.label ?? "Energy"}
        placeholder={energyLevel == null}
        onPress={() => setEnergyOpen(true)}
        onClear={energyLevel ? () => onEnergyChange(null) : undefined}
      />
    </>
  );
  const labelContextChips = (
    <>
      {labelNames.map((name) => {
        const hex = resolveChipHex(labelColorByName.get(name));
        return (
          <MetaChip
            key={name}
            icon={Tag}
            iconColor={hex ?? undefined}
            tone={hex ?? undefined}
            bg={hex ? `${hex}26` : undefined}
            label={name}
            onPress={() => setLabelOpen(true)}
          />
        );
      })}
      <MetaChip
        icon={Plus}
        label={labelNames.length > 0 ? "Label" : "Add label"}
        placeholder
        onPress={() => setLabelOpen(true)}
      />
      {contexts.map((name) => (
        <MetaChip
          key={`ctx:${name}`}
          icon={AtSign}
          label={name}
          onPress={() => setContextOpen(true)}
        />
      ))}
      <MetaChip
        icon={Plus}
        label={contexts.length > 0 ? "Context" : "Add context"}
        placeholder
        onPress={() => setContextOpen(true)}
      />
    </>
  );

  return (
    <View>
      <View
        className={cn(
          "px-4 pt-3 flex-row flex-wrap gap-2.5",
          splitLabelContextRow ? "pb-2" : "pb-3 border-b border-border",
        )}
      >
        <MetaChip
          icon={Calendar}
          label={dueChipLabel}
          placeholder={dueDate == null}
          onPress={() => setDateOpen(true)}
          onClear={dueDate ? () => onDueDateChange(null) : undefined}
        />
        <MetaChip
          icon={Folder}
          label={projectName}
          placeholder={projectId == null}
          onPress={() => setProjectOpen(true)}
        />
        {splitLabelContextRow && extraChips}
        {recurrenceChip}
        {!splitLabelContextRow && priorityEnergyChips}
        {!splitLabelContextRow && labelContextChips}
        {!splitLabelContextRow && extraChips}
      </View>

      {splitLabelContextRow && (
        <View className="px-4 pb-2 flex-row flex-wrap gap-2.5">
          {priorityEnergyChips}
        </View>
      )}

      {splitLabelContextRow && (
        <View className="px-4 pb-3 border-b border-border flex-row flex-wrap gap-2.5">
          {labelContextChips}
        </View>
      )}

      {(projectId != null || showAssignee) && (
        <>
          <Pressable
            onPress={() => setMoreOpen((o) => !o)}
            className="flex-row items-center justify-between px-4 py-3.5 border-b border-border active:bg-muted/20"
          >
            <Text className="text-muted-foreground text-base">More</Text>
            <UiIcon as={ChevronDown} className="text-muted-foreground" size={16}
              style={{
                transform: [{ rotate: moreOpen ? "180deg" : "0deg" }],
              }}
             />
          </Pressable>

          {moreOpen && (
            <View>
              {projectId != null && (
                <MetaRow
                  icon={Layers}
                  label="Section"
                  value={sectionTitle ?? "No section"}
                  dim={sectionTitle == null}
                  onPress={() => setSectionOpen(true)}
                />
              )}
              {showAssignee && (
                <MetaRow
                  icon={Bot}
                  label="Assignee"
                  value={assigneeName ?? "—"}
                  dim={assigneeName == null}
                  onPress={() => setAssigneeOpen(true)}
                />
              )}
            </View>
          )}
        </>
      )}

      <DateSheet
        open={dateOpen}
        value={dueDate}
        onCommitDate={onDueDateChange}
        recurrence={recurrence}
        onCommitRecurrence={onRecurrenceChange}
        onClose={() => setDateOpen(false)}
      />
      <PriorityPickerSheet
        open={priorityOpen}
        value={priority}
        onSelect={onPriorityChange}
        onClose={() => setPriorityOpen(false)}
      />
      <ProjectPickerSheet
        open={projectOpen}
        selectedProjectId={projectId}
        onSelect={(id) => {
          onProjectChange(id);
          if (sectionId != null) onSectionChange(null);
        }}
        onClose={() => setProjectOpen(false)}
      />
      <SectionPickerSheet
        open={sectionOpen}
        projectId={projectId}
        selectedSectionId={sectionId}
        onSelect={onSectionChange}
        onClose={() => setSectionOpen(false)}
      />
      <EnergyPickerSheet
        open={energyOpen}
        value={energyLevel}
        onSelect={onEnergyChange}
        onClose={() => setEnergyOpen(false)}
      />
      <LabelPickerSheet
        open={labelOpen}
        selectedNames={labelNames}
        onCommit={onLabelNamesChange}
        onClose={() => setLabelOpen(false)}
      />
      <LabelPickerSheet
        kind="context"
        open={contextOpen}
        selectedNames={contexts}
        onCommit={onContextsChange}
        onClose={() => setContextOpen(false)}
      />
      {showAssignee && (
        <AssigneePickerSheet
          open={assigneeOpen}
          selectedAgentId={assigneeId ?? null}
          onSelect={(id) => onAssigneeChange?.(id)}
          onClose={() => setAssigneeOpen(false)}
        />
      )}
    </View>
  );
}

function formatChipDate(d: Date): string {
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const datePart = d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
  const hasTime =
    d.getHours() !== 23 || d.getMinutes() !== 59 || d.getSeconds() !== 59;
  if (!hasTime) return datePart;
  return `${datePart} · ${d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: d.getMinutes() === 0 ? undefined : "2-digit",
  })}`;
}

interface MetaRowProps {
  icon: LucideIcon;
  iconColor?: string;
  label: string;
  value: string;
  dim?: boolean;
  onPress: () => void;
}

function MetaRow({
  icon,
  iconColor,
  label,
  value,
  dim,
  onPress,
}: MetaRowProps) {
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center px-4 py-3.5 border-b border-border active:bg-muted/20"
    >
      <UiIcon
        as={icon}
        className="text-muted-foreground"
        color={iconColor}
        size={19}
      />
      <Text className="text-muted-foreground text-base ml-3 w-24">{label}</Text>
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
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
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
          return (
            <Pressable
              onPress={() => {
                onSelect(item?.value ?? null);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted/20"
            >
              <UiIcon
                as={item?.icon ?? Minus}
                className={item?.classes.text ?? "text-muted-foreground"}
                size={18}
              />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item?.label ?? "No preference"}
              </Text>
              {isSelected && <UiIcon as={Check} className="text-primary" size={18}  />}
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

export type { RecurrenceRule } from "./date-sheet";
