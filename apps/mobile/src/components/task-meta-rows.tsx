import { LiaoranIcon } from "./logo-mark";
import {
  taskScheduleFromPicker,
  type TaskAutomationSchedule,
  formatTaskAutomationSchedule,
  hasTaskSchedule,
  type TaskScheduleChange,
  formatRecurrenceLabel,
  resolveChipHex,
} from "@liaoran/shared";
import type { Task, TaskPriority, TaskRecurrence } from "@liaoran/shared";
import { isLiaoranOwned } from "@liaoran/shared/agent/display-name";

import { useLabels } from "@liaoran/shared/hooks/use-labels";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";
import type { RunNowOption } from "@liaoran/shared";
import {
  AtSign,
  Battery,
  BatteryMedium,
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
  UserRound,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo, useState, type ReactNode } from "react";
import {
  Animated,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useTaskFieldAnimation } from "../hooks/use-task-field-animation";
import { TaskFieldHighlight } from "./task-field-highlight";
import {
  findSecretaryAgent,
  getAgentDisplayName,
} from "@liaoran/shared/agent/display-name";
import { useAgents } from "../lib/use-agents";
import { useOrganizationPeople } from "../lib/use-organization-people";
import { useSpaceSnapshot } from "../stores/space-store";
import { TaskOwnerOptions } from "./task-owner-options";
import { useI18n } from "../lib/i18n";
import { useAfterSheetDismiss } from "../lib/use-after-sheet-dismiss";
import type { TranslationKey } from "../locales";
import { BottomSheet } from "./bottom-sheet";
import { DateSheet } from "./date-sheet";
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
  schedule: TaskAutomationSchedule & { alarmEnabled?: boolean | null };
  onScheduleChange: (next: TaskScheduleChange) => void;
  duePlaceholder?: string;

  dueSheetOpen?: boolean;
  onDueSheetOpenChange?: (open: boolean) => void;
  openScheduleOnAgentAssign?: boolean;
  runNow?: RunNowOption;

  recurrence: TaskRecurrence | null;
  supportsRecurrence?: boolean;
  supportsTaskEvents?: boolean;

  contexts: string[];
  onContextsChange: (next: string[]) => void;

  labelNames: string[];
  onLabelNamesChange: (next: string[]) => void;

  assigneeId?: string | null;
  onAssigneeChange?: (next: string | null) => void;

  onAssigneePress?: () => void;

  extraChips?: ReactNode;

  toolbarExtras?: ReactNode;

  splitLabelContextRow?: boolean;

  chipLayout?: "flow" | "grid";
}

interface MetaChipProps {
  icon: LucideIcon;
  iconColor?: string;
  label: string;

  placeholder?: boolean;

  tone?: string;

  textClassName?: string;
  tokenClasses?: TokenClassNames;
  highlight?: ReactNode;
  trailing?: ReactNode;
  onPress: () => void;
  onClear?: () => void;
}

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
      <UiIcon as={icon} className="text-muted-foreground" size={22} />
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
  highlight,
  trailing,
  onPress,
  onClear,
}: MetaChipProps) {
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
      {highlight}
      <UiIcon as={icon} className={textClass} color={iconColor} size={18} />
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
  schedule,
  onScheduleChange,
  duePlaceholder,
  dueSheetOpen,
  onDueSheetOpenChange,
  openScheduleOnAgentAssign = false,
  runNow,
  recurrence,
  supportsRecurrence = true,
  supportsTaskEvents = false,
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

  const { space } = useSpaceSnapshot();
  const organization = space?.kind === "organization";
  const [ownerOpen, setOwnerOpen] = useState(false);
  const afterOwnerSheet = useAfterSheetDismiss();
  const people = useOrganizationPeople();
  const showAssignee = onAssigneeChange != null || onAssigneePress != null;
  const { data: agents } = useAgents();
  const secretary = findSecretaryAgent(agents ?? []);
  const secretaryName = secretary
    ? getAgentDisplayName(secretary, t("brand.agentName"))
    : null;
  const assigneeName = useMemo(() => {
    if (!showAssignee) return null;
    if (assigneeId == null)
      return organization ? t("task.owner.unassigned") : null;
    const person = people.data?.find((member) => member.id === assigneeId);
    if (person) return person.name;
    const assignee = agents?.find((a) => a.id === assigneeId);
    return assignee
      ? getAgentDisplayName(assignee, t("brand.agentName"))
      : organization && people.isSuccess
        ? t("task.owner.membersUnavailable")
        : "—";
  }, [
    showAssignee,
    assigneeId,
    agents,
    organization,
    people.data,
    people.isSuccess,
    t,
  ]);

  function openSchedule() {
    Keyboard.dismiss();
    setDateOpen(true);
  }

  function selectAssignee(id: string | null) {
    onAssigneeChange?.(id);
    setOwnerOpen(false);
    if (!openScheduleOnAgentAssign || !isLiaoranOwned(id, agents ?? [])) return;
    if (ownerOpen) afterOwnerSheet.defer(openSchedule);
    else openSchedule();
  }

  function handleAssigneePress() {
    if (space?.role === "viewer") return;
    if (onAssigneePress) {
      onAssigneePress();
      return;
    }
    if (organization) {
      setOwnerOpen(true);
      return;
    }
    selectAssignee(assigneeId != null ? null : (secretary?.id ?? null));
  }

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
      : (projects?.find((p) => p.id === projectId)?.name ?? "—");
  const sectionTitle =
    sectionId == null
      ? null
      : (allSections?.find((s) => s.id === sectionId)?.title ?? "—");
  const energyOpt = energyLevel
    ? (ENERGY_OPTIONS.find((o) => o.value === energyLevel) ?? null)
    : null;

  const hasSchedule = runNow?.selected || hasTaskSchedule({ ...schedule, dueDate });
  const dueChipLabel = runNow?.selected
    ? runNow.label
    : (formatTaskAutomationSchedule({ ...schedule, dueDate }, t) ??
      duePlaceholder ?? t("mobile.meta.addDue"));
  const dueChipAnimation = useTaskFieldAnimation(dueChipLabel);
  const recurrenceLabel =
    dueDate != null && supportsRecurrence && recurrence
      ? formatRecurrenceLabel(recurrence, t)
      : null;
  const priorityChip = priority ? PRIORITY_ICON[priority] : null;
  function clearDueDate(): void {
    onScheduleChange({
      ...taskScheduleFromPicker(null),
      recurrence: null,
      trigger: null,
    });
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
    <Animated.View style={dueChipAnimation.motionStyle}>
      <MetaChip
        icon={Calendar}
        label={dueChipLabel}
        highlight={<TaskFieldHighlight animation={dueChipAnimation} />}
        placeholder={!hasSchedule}
        onPress={() => setDateOpen(true)}
        trailing={
          recurrenceLabel ? (
            <View className="ml-0.5 flex-row items-center gap-1">
              <View className="h-4 w-px bg-border" />
              <UiIcon
                as={RotateCw}
                className="text-recurrence-foreground"
                size={18}
              />
              <Text className="text-recurrence-foreground text-sm">
                {recurrenceLabel}
              </Text>
            </View>
          ) : undefined
        }
        onClear={hasSchedule ? clearDueDate : undefined}
      />
    </Animated.View>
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

  const assigneeChipNode = (
    <MetaChip
      icon={
        organization && !isLiaoranOwned(assigneeId, agents ?? [])
          ? UserRound
          : LiaoranIcon
      }
      label={assigneeName ?? "—"}
      onPress={handleAssigneePress}
      onClear={
        space?.role !== "viewer" && !onAssigneePress && onAssigneeChange
          ? () => onAssigneeChange(null)
          : undefined
      }
    />
  );
  const pickerSheets = (
    <>
      {organization && showAssignee ? (
        <BottomSheet
          open={ownerOpen}
          onClose={() => setOwnerOpen(false)}
          onDismiss={afterOwnerSheet.flush}
          maxHeightRatio={0.7}
        >
          <ScrollView contentContainerClassName="py-3">
            <TaskOwnerOptions
              active={ownerOpen}
              assigneeId={assigneeId ?? null}
              includeBots
              onSelect={selectAssignee}
            />
          </ScrollView>
        </BottomSheet>
      ) : null}
      <DateSheet
        open={dateOpen}
        value={dueDate}
        schedule={schedule}
        onCommitSchedule={onScheduleChange}
        recurrence={supportsRecurrence ? recurrence : null}
        supportsRecurrence={supportsRecurrence}
        supportsTaskEvents={supportsTaskEvents}
        runNow={runNow}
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
    const setChipNodes: ChipNode[] = [
      ...(hasSchedule ? [{ key: "due", element: dueChipNode }] : []),
      ...(projectId != null
        ? [{ key: "project", element: projectChipNode }]
        : []),
      ...(projectId != null && sectionId != null
        ? [{ key: "section", element: sectionChipNode }]
        : []),
      ...selectedContextChipNodes,
      ...selectedLabelChipNodes,
      ...(priority != null
        ? [{ key: "priority", element: priorityChipNode }]
        : []),
      ...(energyLevel != null
        ? [{ key: "energy", element: energyChipNode }]
        : []),
      ...(showAssignee && (organization || assigneeId != null)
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
            {!hasSchedule && (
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
            {!organization &&
              showAssignee &&
              assigneeId == null &&
              secretary && (
                <MetaToolbarButton
                  icon={LiaoranIcon}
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
          <UiIcon as={X} className="text-muted-foreground" size={22} />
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
          const isSelected =
            item == null ? value == null : item.value === value;
          return (
            <Pressable
              onPress={() => {
                onSelect(item?.value ?? null);
                onClose();
              }}
              className="flex-row items-center px-4 py-3 active:bg-muted"
            >
              <UiIcon
                as={item?.icon ?? Minus}
                className={item?.classes.text ?? "text-muted-foreground"}
                size={18}
              />
              <Text className="text-foreground text-base ml-3 flex-1">
                {item ? t(item.labelKey) : t("mobile.energy.noPreference")}
              </Text>
              {isSelected && (
                <UiIcon as={Check} className="text-primary" size={18} />
              )}
            </Pressable>
          );
        }}
        ItemSeparatorComponent={() => <View className="h-px bg-border mx-4" />}
      />
    </BottomSheet>
  );
}

export type { RecurrenceRule } from "./date-sheet";
