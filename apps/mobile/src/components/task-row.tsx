import type {
  Project,
  Task,
  TaskPriority,
  TaskStatus,
} from "@liaoran/shared";
import {
  formatDueDate,
  getDueDateTier,
  resolveChipHex,
} from "@liaoran/shared";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import { router } from "expo-router";
import {
  Archive,
  Battery,
  BatteryMedium,
  Bot,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Folder,
  Inbox,
  Loader2,
  Minus,
  RotateCw,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { RectButton, Swipeable } from "react-native-gesture-handler";
import { useActiveAgentTaskIds, useAgents } from "../lib/use-agents";
import { STATUS_COLORS, type ThemeColors } from "../styles/themes/colors";
import { useThemeColors, useTheme } from "../styles/themes/use-theme-colors";

interface TaskRowProps {
  task: Task;
  onPress?: () => void;
  /** Swipe-right on a NON-done task — mark done. */
  onComplete?: () => void;
  /** Swipe-right on an ALREADY-done task — move back to inbox. */
  onUncomplete?: () => void;
  /** Swipe-left on an OPEN task — archive (status -> "archived"). */
  onArchive?: () => void;
  /** Swipe-left on an ALREADY-archived task — delete permanently. */
  onDelete?: () => void;
}

// Status pill palette — mirrors web's STATUS_TONE so the same task
// reads the same on mobile and desktop. References STATUS_COLORS so
// the tinted backgrounds stay consistent with chips/banners elsewhere.
const STATUS_STYLE: Record<
  TaskStatus,
  { bg: string; border: string; text: string; label: string }
> = {
  inbox:       { ...STATUS_COLORS.neutral, text: STATUS_COLORS.neutral.fg, label: "Inbox" },
  next:        { ...STATUS_COLORS.info,    text: STATUS_COLORS.info.fg,    label: "Next" },
  in_progress: { ...STATUS_COLORS.warning, text: STATUS_COLORS.warning.fg, label: "In progress" },
  waiting:     { ...STATUS_COLORS.accent,  text: STATUS_COLORS.accent.fg,  label: "Waiting" },
  blocked:     { ...STATUS_COLORS.danger,  text: STATUS_COLORS.danger.fg,  label: "Blocked" },
  someday:     { ...STATUS_COLORS.neutral, text: STATUS_COLORS.neutral.fg, label: "Someday" },
  reference:   { ...STATUS_COLORS.neutral, text: STATUS_COLORS.neutral.fg, label: "Reference" },
  done:        { ...STATUS_COLORS.success, text: STATUS_COLORS.success.fg, label: "Done" },
  archived:    { ...STATUS_COLORS.neutral, text: STATUS_COLORS.neutral.fg, label: "Archived" },
};

const PRIORITY_DISPLAY: Record<
  TaskPriority,
  { Icon: LucideIcon; color: string; label: string }
> = {
  urgent: { Icon: ChevronsUp,   color: STATUS_COLORS.danger.fg,  label: "Urgent" },
  high:   { Icon: ChevronUp,    color: STATUS_COLORS.warning.fg, label: "High" },
  medium: { Icon: Minus,        color: STATUS_COLORS.neutral.fg, label: "Medium" },
  low:    { Icon: ChevronDown,  color: STATUS_COLORS.neutral.fg, label: "Low" },
};

const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  { Icon: LucideIcon; color: string; label: string }
> = {
  high:   { Icon: Zap,           color: STATUS_COLORS.warning.fg, label: "High" },
  medium: { Icon: BatteryMedium, color: STATUS_COLORS.neutral.fg, label: "Medium" },
  low:    { Icon: Battery,       color: STATUS_COLORS.neutral.fg, label: "Low" },
};

function dueDateColor(d: Date, closed: boolean, c: ThemeColors): string {
  if (closed) return c.mutedForeground;
  switch (getDueDateTier(d)) {
    case "overdue":
      return STATUS_COLORS.danger.fg;
    case "today":
      return STATUS_COLORS.warning.fg;
    case "this-week":
      return c.foreground;
    default:
      return c.mutedForeground;
  }
}

function CompleteAction() {
  return (
    <RectButton
      style={{
        backgroundColor: STATUS_COLORS.success.fg,
        justifyContent: "center",
        alignItems: "flex-start",
        paddingLeft: 24,
        flex: 1,
      }}
    >
      <Check color="#ffffff" size={22} />
    </RectButton>
  );
}

function UncompleteAction() {
  return (
    <RectButton
      style={{
        backgroundColor: STATUS_COLORS.info.fg,
        justifyContent: "center",
        alignItems: "flex-start",
        paddingLeft: 24,
        flex: 1,
      }}
    >
      <Inbox color="#ffffff" size={22} />
    </RectButton>
  );
}

function ArchiveAction() {
  return (
    <RectButton
      style={{
        backgroundColor: STATUS_COLORS.warning.fg,
        justifyContent: "center",
        alignItems: "flex-end",
        paddingRight: 24,
        flex: 1,
      }}
    >
      <Archive color="#ffffff" size={22} />
    </RectButton>
  );
}

function DeleteAction() {
  const theme = useTheme();
  return (
    <RectButton
      style={{
        backgroundColor: theme.colors.destructive,
        justifyContent: "center",
        alignItems: "flex-end",
        paddingRight: 24,
        flex: 1,
      }}
    >
      <Trash2 color="#ffffff" size={22} />
    </RectButton>
  );
}

export function TaskRow({
  task,
  onPress,
  onComplete,
  onUncomplete,
  onArchive,
  onDelete,
}: TaskRowProps) {
  const theme = useTheme();

  const c = useThemeColors();
  const swipeRef = useRef<Swipeable | null>(null);
  // Two-stage destructive (left swipe): open → archive (amber);
  // archived → delete (red).
  const swipeLeftHandler = task.status === "archived" ? onDelete : onArchive;
  const renderSwipeLeft =
    task.status === "archived" ? DeleteAction : ArchiveAction;
  // Two-stage complete (right swipe): non-done → done (green);
  // done → back to inbox (blue).
  const swipeRightHandler =
    task.status === "done" ? onUncomplete : onComplete;
  const renderSwipeRight =
    task.status === "done" ? UncompleteAction : CompleteAction;
  // Rows can render tasks bound to archived projects (e.g. surfaced
  // by Today/Tasks "all" filters), so include archived projects in
  // the lookup map.
  const { data: projects } = useProjects(true);
  // Both queries are React-Query cached + WS-invalidated; the cost of
  // calling them per row is one Map lookup. See the bulk-fetch note on
  // useActiveAgentTaskIds.
  const { data: agents } = useAgents();
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();

  const status = task.status as TaskStatus;
  const isClosed = status === "done" || status === "archived";
  const statusStyle = STATUS_STYLE[status];
  const priority = task.priority ?? null;
  const energy = task.energyLevel ?? null;
  // task.labels carries both kinds; contexts render below from
  // task.contexts so filter the labels strip to "label" only.
  const labels = filterLabelsByKind(task.labels, "label");
  const contexts = task.contexts ?? [];
  const project = useMemo<Project | undefined>(
    () =>
      task.projectId
        ? projects?.find((p) => p.id === task.projectId)
        : undefined,
    [task.projectId, projects],
  );
  const assignee = useMemo(
    () =>
      task.assigneeId
        ? agents?.find((a) => a.id === task.assigneeId)
        : undefined,
    [task.assigneeId, agents],
  );
  const activeAgentTask = activeAgentTaskIds?.get(task.id) ?? null;
  const recurrenceLabel = task.recurrence
    ? task.recurrence.rule.charAt(0).toUpperCase() +
      task.recurrence.rule.slice(1)
    : null;

  const hasMeta =
    priority !== null ||
    energy !== null ||
    labels.length > 0 ||
    contexts.length > 0 ||
    !!recurrenceLabel ||
    !!project ||
    !!assignee ||
    !!activeAgentTask;

  function handleRowPress() {
    if (onPress) {
      onPress();
      return;
    }
    router.push(`/tasks/${task.id}`);
  }

  return (
    <Swipeable
      ref={swipeRef}
      friction={2}
      leftThreshold={80}
      rightThreshold={80}
      renderLeftActions={
        swipeRightHandler ? () => renderSwipeRight() : undefined
      }
      renderRightActions={
        swipeLeftHandler ? () => renderSwipeLeft() : undefined
      }
      onSwipeableOpen={(direction) => {
        swipeRef.current?.close();
        if (direction === "left" && swipeRightHandler) swipeRightHandler();
        if (direction === "right" && swipeLeftHandler) swipeLeftHandler();
      }}
    >
      <Pressable
        onPress={handleRowPress}
        className="px-4 py-3 bg-background active:bg-muted/20"
      >
        {/* Top line: status pill · title (truncated) · due chip */}
        <View className="flex-row items-center gap-2">
          <View
            style={{
              backgroundColor: statusStyle.bg,
              borderColor: statusStyle.border,
              borderWidth: 1,
              borderRadius: 999,
              paddingHorizontal: 8,
              paddingVertical: 2,
            }}
          >
            <Text
              className="text-xs font-medium"
              style={{ color: statusStyle.text }}
            >
              {statusStyle.label}
            </Text>
          </View>
          <Text
            className={
              isClosed
                ? "flex-1 text-muted-foreground text-base line-through"
                : "flex-1 text-foreground text-base"
            }
            numberOfLines={1}
          >
            {task.title}
          </Text>
          {task.dueDate && (
            <View className="flex-row items-center gap-1">
              <Calendar
                size={12}
                color={dueDateColor(task.dueDate, isClosed, c)}
              />
              <Text
                className="text-xs"
                style={{ color: dueDateColor(task.dueDate, isClosed, c) }}
              >
                {formatDueDate(task.dueDate)}
              </Text>
            </View>
          )}
        </View>

        {hasMeta && (
          <View className="flex-row flex-wrap items-center gap-1.5 mt-1.5">
            {priority && (
              <View className="flex-row items-center gap-0.5">
                <PRIORITY_DISPLAY_Icon priority={priority} />
                <Text
                  className="text-xs"
                  style={{ color: PRIORITY_DISPLAY[priority].color }}
                >
                  {PRIORITY_DISPLAY[priority].label}
                </Text>
              </View>
            )}
            {energy && (
              <View className="flex-row items-center gap-0.5">
                <ENERGY_DISPLAY_Icon energy={energy} />
                <Text
                  className="text-xs"
                  style={{ color: ENERGY_DISPLAY[energy].color }}
                >
                  {ENERGY_DISPLAY[energy].label}
                </Text>
              </View>
            )}
            {labels.map((label) => {
              const hex = resolveChipHex(label.color);
              return (
                <View
                  key={label.name}
                  className="rounded px-1.5 py-0.5"
                  style={
                    hex
                      ? { backgroundColor: `${hex}4d` }
                      : undefined
                  }
                >
                  <Text
                    className={
                      hex ? "text-xs text-foreground" : "text-xs text-muted-foreground"
                    }
                  >
                    {label.name}
                  </Text>
                </View>
              );
            })}
            {contexts.map((c) => (
              <View
                key={c}
                className="rounded px-1.5 py-0.5"
                style={{ backgroundColor: STATUS_COLORS.info.border }}
              >
                <Text className="text-xs text-foreground">{c}</Text>
              </View>
            ))}
            {recurrenceLabel && (
              <View
                className="flex-row items-center gap-0.5 rounded px-1.5 py-0.5"
                style={{ backgroundColor: STATUS_COLORS.success.bg }}
              >
                <RotateCw color={theme.status.success.fg} size={11} />
                <Text className="text-xs" style={{ color: theme.status.success.fg }}>
                  {recurrenceLabel}
                </Text>
              </View>
            )}
            {assignee && (
              <View
                className="flex-row items-center gap-0.5 rounded-full border border-border bg-background px-2 py-0.5"
              >
                <Bot color={c.mutedForeground} size={11} />
                <Text className="text-xs text-muted-foreground">
                  @{assignee.name}
                </Text>
              </View>
            )}
            {activeAgentTask && (
              <View
                className="flex-row items-center gap-1 rounded-full border px-2 py-0.5"
                style={{
                  borderColor: STATUS_COLORS.warning.border,
                  backgroundColor: STATUS_COLORS.warning.bg,
                }}
              >
                <Loader2 color={STATUS_COLORS.warning.fg} size={11} />
                <Text className="text-xs" style={{ color: STATUS_COLORS.warning.fg }}>
                  Running
                </Text>
              </View>
            )}
            {project && (
              <View className="flex-row items-center gap-0.5 ml-auto">
                <Folder color={c.mutedForeground} size={11} />
                <Text
                  className="text-xs text-muted-foreground"
                  numberOfLines={1}
                >
                  {project.name}
                </Text>
              </View>
            )}
          </View>
        )}
      </Pressable>
    </Swipeable>
  );
}

// Tiny helpers to keep the JSX above readable — these just look up the
// styled icon for the current priority/energy enum.
function PRIORITY_DISPLAY_Icon({ priority }: { priority: TaskPriority }) {
  const { Icon, color } = PRIORITY_DISPLAY[priority];
  return <Icon color={color} size={12} />;
}

function ENERGY_DISPLAY_Icon({
  energy,
}: {
  energy: NonNullable<Task["energyLevel"]>;
}) {
  const { Icon, color } = ENERGY_DISPLAY[energy];
  return <Icon color={color} size={12} />;
}
