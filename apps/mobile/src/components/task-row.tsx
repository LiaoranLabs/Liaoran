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
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import { useLiveQuery } from "@tanstack/react-db";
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
import { projectsCollection } from "../collections/projects";
import { useActiveAgentTaskIds, useAgents } from "../lib/use-agents";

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
// reads the same on mobile and desktop.
const STATUS_STYLE: Record<
  TaskStatus,
  { bg: string; border: string; text: string; label: string }
> = {
  inbox: {
    bg: "rgba(148,163,184,0.10)",
    border: "rgba(148,163,184,0.35)",
    text: "#cbd5e1",
    label: "Inbox",
  },
  next: {
    bg: "rgba(59,130,246,0.12)",
    border: "rgba(59,130,246,0.35)",
    text: "#93c5fd",
    label: "Next",
  },
  in_progress: {
    bg: "rgba(245,158,11,0.12)",
    border: "rgba(245,158,11,0.35)",
    text: "#fcd34d",
    label: "In progress",
  },
  waiting: {
    bg: "rgba(139,92,246,0.12)",
    border: "rgba(139,92,246,0.35)",
    text: "#c4b5fd",
    label: "Waiting",
  },
  blocked: {
    bg: "rgba(239,68,68,0.12)",
    border: "rgba(239,68,68,0.35)",
    text: "#fca5a5",
    label: "Blocked",
  },
  someday: {
    bg: "rgba(113,113,122,0.12)",
    border: "rgba(113,113,122,0.35)",
    text: "#d4d4d8",
    label: "Someday",
  },
  reference: {
    bg: "rgba(100,116,139,0.12)",
    border: "rgba(100,116,139,0.35)",
    text: "#cbd5e1",
    label: "Reference",
  },
  done: {
    bg: "rgba(16,185,129,0.12)",
    border: "rgba(16,185,129,0.35)",
    text: "#6ee7b7",
    label: "Done",
  },
  archived: {
    bg: "rgba(63,63,70,0.40)",
    border: "rgba(63,63,70,0.50)",
    text: "#a1a1aa",
    label: "Archived",
  },
};

const PRIORITY_DISPLAY: Record<
  TaskPriority,
  { Icon: LucideIcon; color: string; label: string }
> = {
  urgent: { Icon: ChevronsUp, color: "#f87171", label: "Urgent" },
  high: { Icon: ChevronUp, color: "#fbbf24", label: "High" },
  medium: { Icon: Minus, color: "#8a8f98", label: "Medium" },
  low: { Icon: ChevronDown, color: "#94a3b8", label: "Low" },
};

const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  { Icon: LucideIcon; color: string; label: string }
> = {
  high: { Icon: Zap, color: "#fbbf24", label: "High" },
  medium: { Icon: BatteryMedium, color: "#8a8f98", label: "Medium" },
  low: { Icon: Battery, color: "#94a3b8", label: "Low" },
};

function dueDateColor(d: Date, closed: boolean): string {
  if (closed) return "#8a8f98";
  switch (getDueDateTier(d)) {
    case "overdue":
      return "#f87171";
    case "today":
      return "#fbbf24";
    case "this-week":
      return "#f7f8f8";
    default:
      return "#8a8f98";
  }
}

function CompleteAction() {
  return (
    <RectButton
      style={{
        backgroundColor: "#10b981",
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
        backgroundColor: "#3b82f6",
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
        backgroundColor: "#f59e0b",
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
  return (
    <RectButton
      style={{
        backgroundColor: "#ef4444",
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
  const { data: projects } = useLiveQuery((q) =>
    q.from({ project: projectsCollection }),
  );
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
                color={dueDateColor(task.dueDate, isClosed)}
              />
              <Text
                className="text-xs"
                style={{ color: dueDateColor(task.dueDate, isClosed) }}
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
                style={{ backgroundColor: "rgba(59,130,246,0.3)" }}
              >
                <Text className="text-xs text-foreground">{c}</Text>
              </View>
            ))}
            {recurrenceLabel && (
              <View
                className="flex-row items-center gap-0.5 rounded px-1.5 py-0.5"
                style={{ backgroundColor: "rgba(16,185,129,0.12)" }}
              >
                <RotateCw color="#34d399" size={11} />
                <Text className="text-xs" style={{ color: "#34d399" }}>
                  {recurrenceLabel}
                </Text>
              </View>
            )}
            {assignee && (
              <View
                className="flex-row items-center gap-0.5 rounded-full border border-border bg-background px-2 py-0.5"
              >
                <Bot color="#8a8f98" size={11} />
                <Text className="text-xs text-muted-foreground">
                  @{assignee.name}
                </Text>
              </View>
            )}
            {activeAgentTask && (
              <View
                className="flex-row items-center gap-1 rounded-full border px-2 py-0.5"
                style={{
                  borderColor: "rgba(245,158,11,0.3)",
                  backgroundColor: "rgba(245,158,11,0.1)",
                }}
              >
                <Loader2 color="#fcd34d" size={11} />
                <Text className="text-xs" style={{ color: "#fcd34d" }}>
                  Running
                </Text>
              </View>
            )}
            {project && (
              <View className="flex-row items-center gap-0.5 ml-auto">
                <Folder color="#8a8f98" size={11} />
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
