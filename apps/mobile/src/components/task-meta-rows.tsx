// Todoist-style compact meta surface for capture and task detail.
// Core scheduling chips stay first; labels and contexts can either
// share that strip or move to their own row for add-task rhythm.
import type { Task, TaskPriority, TaskRecurrence } from "@liaoran/shared";
import { formatRecurrenceLabel, resolveChipHex } from "@liaoran/shared";
import { useLabels } from "@liaoran/shared/hooks/use-labels";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";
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
  Flag,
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
import {
  findSecretaryAgent,
  getAgentDisplayName,
} from "@liaoran/shared/agent/display-name";
import { useAgents } from "../lib/use-agents";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
import { BottomSheet } from "./bottom-sheet";
import { DateSheet } from "./date-sheet";
import { LabelPickerSheet } from "./label-picker-sheet";
import { PriorityPickerSheet } from "./priority-picker-sheet";
import { ProjectPickerSheet } from "./project-picker-sheet";
import { SectionPickerSheet } from "./section-picker-sheet";
import { formatTaskDatePickerChip } from "@liaoran/shared/util/date-display";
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
  labelKey: TranslationKey;
  icon: LucideIcon;
  classes: TokenClassNames;
}

const ENERGY_OPTIONS: EnergyOption[] = [
  {
    value: "low",
    labelKey: "task.energy.low",
    icon: Battery,
    classes: ENERGY_CLASSES.low,
  },
  {
    value: "medium",
    labelKey: "task.energy.medium",
    icon: BatteryMedium,
    classes: ENERGY_CLASSES.medium,
  },
  {
    value: "high",
    labelKey: "task.energy.high",
    icon: Zap,
    classes: ENERGY_CLASSES.high,
  },
];

const PRIORITY_ICON: Record<
  TaskPriority,
  { icon: LucideIcon; classes: TokenClassNames; labelKey: TranslationKey }
> = {
  urgent: {
    icon: ChevronsUp,
    classes: PRIORITY_CLASSES.urgent,
    labelKey: "task.priority.urgent",
  },
  high: {
    icon: ChevronUp,
    classes: PRIORITY_CLASSES.high,
    labelKey: "task.priority.high",
  },
  medium: {
    icon: Minus,
    classes: PRIORITY_CLASSES.medium,
    labelKey: "task.priority.medium",
  },
  low: {
    icon: ChevronDown,
    classes: PRIORITY_CLASSES.low,
    labelKey: "task.priority.low",
  },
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
  duePlaceholder?: string;
  /** Task detail can control the existing date sheet so the agent
   * action menu can open it after its own Modal dismisses. */
  dueSheetOpen?: boolean;
  onDueSheetOpenChange?: (open: boolean) => void;

  /** Full recurrence so custom intervals (agent-set) display; edits
   * from the picker still commit one of the preset rules. */
  recurrence: TaskRecurrence | null;
  onRecurrenceChange: (next: TaskRecurrence | null) => void;
  supportsRecurrence?: boolean;

  contexts: string[];
  onContextsChange: (next: string[]) => void;

  labelNames: string[];
  onLabelNamesChange: (next: string[]) => void;

  /** Assignee row appears only when both are supplied. */
  assigneeId?: string | null;
  onAssigneeChange?: (next: string | null) => void;
  /** Task detail uses the web-parity agent action sheet instead of
   * mutating assignee directly. Capture leaves this unset. */
  onAssigneePress?: () => void;

  /** Extra task-scope action chips rendered alongside the primary meta chips. */
  extraChips?: ReactNode;
  /** Icon-only buttons appended to the grid layout's add-toolbar. */
  toolbarExtras?: ReactNode;

  /** Move labels and contexts into their own chip row for capture-style forms. */
  splitLabelContextRow?: boolean;

  /** Capture uses fixed two-column chip rhythm; task detail keeps flow rows. */
  chipLayout?: "flow" | "grid";
}

interface MetaChipProps {
  icon: LucideIcon;
  iconColor?: string;
  label: string;
  /** Faded styling for placeholder chips such as empty date/project. */
  placeholder?: boolean;
  /** Hex text color (e.g. a label's own color). */
  tone?: string;
  /** Semantic text color class (e.g. contexts' info tone). */
  textClassName?: string;
  tokenClasses?: TokenClassNames;
  trailing?: ReactNode;
  onPress: () => void;
  onClear?: () => void;
}

/** Icon-only affordance for an UNSET field: the add-toolbar under the
 * set-field chips. Fields only occupy chip space once they hold a value. */
export function MetaToolbarButton({
  icon,
  label,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityLabel={label}
      className="size-9 items-center justify-center rounded-md active:opacity-70"
    >
      <UiIcon as={icon} className="text-muted-foreground" size={18} />
    </Pressable>
  );
}

interface ChipNode {
  key: string;
  element: ReactNode;
}

function MetaChip({
  icon,
  iconColor,
  label,
  placeholder,
  tone,
  textClassName,
  tokenClasses,
  trailing,
  onPress,
  onClear,
}: MetaChipProps) {
  // Button form: unlike the task rows' passive bare fields, detail
  // chips are tappable editors, and on the light theme no neutral tint
  // has enough contrast to carry that alone — so buttons keep a border
  // as their affordance, with the flat system's small radius and
  // semantic text colors. Placeholders drop the card fill.
  const textClass =
    textClassName ??
    tokenClasses?.text ??
    (placeholder ? "text-muted-foreground" : "text-foreground");
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      className={cn(
        "min-h-9 min-w-0 flex-row items-center gap-1.5 rounded-md border border-border px-3 py-1.5 active:opacity-70",
        placeholder ? "bg-transparent" : "bg-card",
      )}
    >
      <UiIcon
        as={icon}
        className={textClass}
        color={iconColor}
        size={15}
      />
      <Text
        className={cn("shrink text-sm", textClass)}
        numberOfLines={1}
        style={tone ? { color: tone } : undefined}
      >
        {label}
      </Text>
      {trailing}
      {onClear && (
        <Pressable onPress={onClear} hitSlop={6}>
          <UiIcon as={X} className={textClass} color={tone} size={14} />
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
  duePlaceholder,
  dueSheetOpen,
  onDueSheetOpenChange,
  recurrence,
  onRecurrenceChange,
  supportsRecurrence = true,
  contexts,
  onContextsChange,
  labelNames,
  onLabelNamesChange,
  assigneeId,
  onAssigneeChange,
  onAssigneePress,
  extraChips,
  toolbarExtras,
  splitLabelContextRow,
  chipLayout = "flow",
}: TaskMetaRowsProps) {
  const { t, locale } = useI18n();
  const [internalDateOpen, setInternalDateOpen] = useState(false);
  const dateOpen = dueSheetOpen ?? internalDateOpen;
  function setDateOpen(open: boolean) {
    if (dueSheetOpen === undefined) setInternalDateOpen(open);
    onDueSheetOpenChange?.(open);
  }
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [energyOpen, setEnergyOpen] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);

  const showAssignee = onAssigneeChange != null;
  const { data: agents } = useAgents();
  const secretary = findSecretaryAgent(agents ?? []);
  const secretaryName = secretary
    ? getAgentDisplayName(secretary, t("brand.agentName"))
    : null;
  const assigneeName = useMemo(() => {
    if (!showAssignee || assigneeId == null) return null;
    const assignee = agents?.find((a) => a.id === assigneeId);
    return assignee
      ? getAgentDisplayName(assignee, t("brand.agentName"))
      : "—";
  }, [showAssignee, assigneeId, agents, t]);

  function handleAssigneePress() {
    if (onAssigneePress) {
      onAssigneePress();
      return;
    }
    onAssigneeChange?.(
      assigneeId != null ? null : (secretary?.id ?? null),
    );
  }

  // Live data for the chip-row name + color lookups:
  //   • projects: name resolution for the bound projectId (include
  //     archived so an archived project still renders its name).
  //   • sections: name resolution for the bound sectionId. Scoped to
  //     the current project — includeArchived so a task that lives
  //     in a since-archived section still shows the right title.
  //   • labels: color lookup keyed by name; not project-scoped because
  //     a task may carry global labels alongside project labels.
  const { data: projects } = useProjects(true);
  const { data: allSections } = useSections(projectId, {
    includeArchived: true,
  });
  const { data: allLabels } = useLabels();
  const labelColorByName = useMemo(() => {
    const map = new Map<string, string | null | undefined>();
    for (const l of allLabels ?? []) map.set(l.name, l.color);
    return map;
  }, [allLabels]);

  const projectName =
    projectId == null
      ? chipLayout === "grid"
        ? t("mobile.sheet.project")
        : t("mobile.project.noProject")
      : projects?.find((p) => p.id === projectId)?.name ?? "—";
  const sectionTitle =
    sectionId == null
      ? null
      : allSections?.find((s) => s.id === sectionId)?.title ?? "—";
  const energyOpt = energyLevel
    ? ENERGY_OPTIONS.find((o) => o.value === energyLevel) ?? null
    : null;

  const dueChipLabel =
    dueDate != null
      ? formatTaskDatePickerChip(dueDate, locale)
      : (duePlaceholder ?? t("mobile.meta.addDue"));
  const recurrenceLabel =
    dueDate != null && supportsRecurrence && recurrence
      ? formatRecurrenceLabel(recurrence, t)
      : null;
  const priorityChip = priority ? PRIORITY_ICON[priority] : null;
  function clearDueDate() {
    onDueDateChange(null);
    if (supportsRecurrence && recurrence) onRecurrenceChange(null);
  }
  const priorityChipNode = (
    <MetaChip
      icon={priorityChip?.icon ?? Minus}
      tokenClasses={priorityChip?.classes}
      label={
        priorityChip ? t(priorityChip.labelKey) : t("task.detail.priority")
      }
      placeholder={priority == null}
      onPress={() => setPriorityOpen(true)}
      onClear={priority ? () => onPriorityChange(null) : undefined}
    />
  );
  const energyChipNode = (
    <MetaChip
      icon={energyOpt?.icon ?? Zap}
      tokenClasses={energyOpt?.classes}
      label={energyOpt ? t(energyOpt.labelKey) : t("task.detail.energy")}
      placeholder={energyLevel == null}
      onPress={() => setEnergyOpen(true)}
      onClear={energyLevel ? () => onEnergyChange(null) : undefined}
    />
  );
  const priorityEnergyChips = (
    <>
      {priorityChipNode}
      {energyChipNode}
    </>
  );
  const selectedLabelChipNodes: ChipNode[] = labelNames.map((name) => {
    const hex = resolveChipHex(labelColorByName.get(name));
    return {
      key: `label:${name}`,
      element: (
        <MetaChip
          icon={Tag}
          iconColor={hex ?? undefined}
          tone={hex ?? undefined}
          label={name}
          onPress={() => setLabelOpen(true)}
        />
      ),
    };
  });
  const addLabelChipNode: ChipNode = {
    key: "label:add",
    element: (
      <MetaChip
        icon={Plus}
        label={
          labelNames.length > 0
            ? t("mobile.meta.label")
            : t("mobile.meta.addLabel")
        }
        placeholder
        onPress={() => setLabelOpen(true)}
      />
    ),
  };
  const labelChipNodes = [...selectedLabelChipNodes, addLabelChipNode];
  const selectedContextChipNodes: ChipNode[] = contexts.map((name) => ({
    key: `context:${name}`,
    element: (
      <MetaChip
        icon={AtSign}
        textClassName="text-info-foreground"
        label={name.replace(/^@/, "")}
        onPress={() => setContextOpen(true)}
      />
    ),
  }));
  const addContextChipNode: ChipNode = {
    key: "context:add",
    element: (
      <MetaChip
        icon={Plus}
        label={
          contexts.length > 0
            ? t("mobile.meta.context")
            : t("mobile.meta.addContext")
        }
        placeholder
        onPress={() => setContextOpen(true)}
      />
    ),
  };
  const contextChipNodes = [...selectedContextChipNodes, addContextChipNode];
  const labelContextChips = (
    <>
      {labelChipNodes.map((item) => (
        <View key={item.key}>{item.element}</View>
      ))}
      {contextChipNodes.map((item) => (
        <View key={item.key}>{item.element}</View>
      ))}
    </>
  );
  const dueChipNode = (
    <MetaChip
      icon={Calendar}
      label={dueChipLabel}
      placeholder={dueDate == null}
      onPress={() => setDateOpen(true)}
      trailing={
        recurrenceLabel ? (
          <View className="ml-0.5 flex-row items-center gap-1">
            <View className="h-4 w-px bg-border" />
            <UiIcon
              as={RotateCw}
              className="text-recurrence-foreground"
              size={13}
            />
            <Text className="text-recurrence-foreground text-sm">
              {recurrenceLabel}
            </Text>
          </View>
        ) : undefined
      }
      onClear={dueDate ? clearDueDate : undefined}
    />
  );
  const projectChipNode = (
    <MetaChip
      icon={Folder}
      label={projectName}
      placeholder={projectId == null}
      onPress={() => setProjectOpen(true)}
    />
  );
  const sectionChipNode = (
    <MetaChip
      icon={Layers}
      label={sectionTitle ?? "—"}
      onPress={() => setSectionOpen(true)}
      onClear={() => onSectionChange(null)}
    />
  );
  // Task detail routes this press into the same action menu as web.
  // Capture has no persisted task to run yet, so it retains the local
  // form toggle fallback.
  const assigneeChipNode = (
    <MetaChip
      icon={Bot}
      label={assigneeName ?? "—"}
      onPress={handleAssigneePress}
      onClear={
        !onAssigneePress && onAssigneeChange
          ? () => onAssigneeChange(null)
          : undefined
      }
    />
  );
  const pickerSheets = (
    <>
      <DateSheet
        open={dateOpen}
        value={dueDate}
        onCommitDate={onDueDateChange}
        recurrence={supportsRecurrence ? recurrence : null}
        onCommitRecurrence={
          supportsRecurrence ? onRecurrenceChange : undefined
        }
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
        selectedSectionId={sectionId}
        onSelect={(id, nextSectionId) => {
          onProjectChange(id);
          onSectionChange(nextSectionId);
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
    </>
  );

  if (splitLabelContextRow && chipLayout === "grid") {
    // Set fields render as value chips; unset fields collapse into one
    // icon-only add-toolbar — an empty task shows a single quiet row
    // instead of a wall of placeholder chips.
    // Field order matches the task rows' metadata line: due, contexts,
    // labels, priority, energy, project/section, assignee.
    const setChipNodes: ChipNode[] = [
      ...(dueDate != null ? [{ key: "due", element: dueChipNode }] : []),
      ...selectedContextChipNodes,
      ...selectedLabelChipNodes,
      ...(priority != null
        ? [{ key: "priority", element: priorityChipNode }]
        : []),
      ...(energyLevel != null
        ? [{ key: "energy", element: energyChipNode }]
        : []),
      ...(projectId != null
        ? [{ key: "project", element: projectChipNode }]
        : []),
      ...(projectId != null && sectionId != null
        ? [{ key: "section", element: sectionChipNode }]
        : []),
      ...(showAssignee && assigneeId != null
        ? [{ key: "assignee", element: assigneeChipNode }]
        : []),
    ];
    return (
      <View>
        <View className="px-4 pt-2.5 pb-2 gap-2">
          {setChipNodes.length > 0 && (
            <View className="flex-row flex-wrap gap-2">
              {setChipNodes.map((item) => (
                <View key={item.key} className="max-w-full">
                  {item.element}
                </View>
              ))}
            </View>
          )}
          <View className="flex-row flex-wrap items-center gap-1">
            {dueDate == null && (
              <MetaToolbarButton
                icon={Calendar}
                label={duePlaceholder ?? t("mobile.meta.addDue")}
                onPress={() => setDateOpen(true)}
              />
            )}
            {projectId == null && (
              <MetaToolbarButton
                icon={Folder}
                label={t("mobile.sheet.project")}
                onPress={() => setProjectOpen(true)}
              />
            )}
            {projectId != null && sectionId == null && (
              <MetaToolbarButton
                icon={Layers}
                label={t("mobile.sheet.section")}
                onPress={() => setSectionOpen(true)}
              />
            )}
            {contexts.length === 0 && (
              <MetaToolbarButton
                icon={AtSign}
                label={t("mobile.meta.addContext")}
                onPress={() => setContextOpen(true)}
              />
            )}
            {labelNames.length === 0 && (
              <MetaToolbarButton
                icon={Tag}
                label={t("mobile.meta.addLabel")}
                onPress={() => setLabelOpen(true)}
              />
            )}
            {priority == null && (
              <MetaToolbarButton
                icon={Flag}
                label={t("task.detail.priority")}
                onPress={() => setPriorityOpen(true)}
              />
            )}
            {energyLevel == null && (
              <MetaToolbarButton
                icon={Zap}
                label={t("task.detail.energy")}
                onPress={() => setEnergyOpen(true)}
              />
            )}
            {toolbarExtras}
            {showAssignee && assigneeId == null && secretary && (
              <MetaToolbarButton
                icon={Bot}
                label={secretaryName ?? secretary.name}
                onPress={handleAssigneePress}
              />
            )}
          </View>
        </View>

        {pickerSheets}
      </View>
    );
  }

  return (
    <View>
      <View
        className={cn(
          "px-4 pt-2.5 flex-row flex-wrap gap-2",
          splitLabelContextRow ? "pb-2" : "pb-3 border-b border-hairline",
        )}
      >
        {dueChipNode}
        {projectChipNode}
        {splitLabelContextRow && extraChips}
        {!splitLabelContextRow && priorityEnergyChips}
        {!splitLabelContextRow && labelContextChips}
        {!splitLabelContextRow && extraChips}
      </View>

      {splitLabelContextRow && (
        <View className="px-4 pb-2 flex-row flex-wrap gap-2">
          {priorityEnergyChips}
        </View>
      )}

      {splitLabelContextRow && (
        <View className="px-4 pb-3 border-b border-hairline flex-row flex-wrap gap-2">
          {labelContextChips}
        </View>
      )}

      {pickerSheets}
    </View>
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
  const { t } = useI18n();

  return (
    <BottomSheet open={open} onClose={onClose} maxHeightRatio={0.5}>
      <View className="flex-row items-center justify-between px-4 py-3 border-b border-hairline">
        <Pressable onPress={onClose} hitSlop={8}>
          <UiIcon as={X} className="text-muted-foreground" size={22}  />
        </Pressable>
        <Text className="text-foreground text-base font-semibold">
          {t("task.detail.energy")}
        </Text>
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
                {item ? t(item.labelKey) : t("mobile.energy.noPreference")}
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
