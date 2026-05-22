import type {
  Project,
  Task,
  TaskPriority,
  TaskStatus,
} from "@liaoran/shared";
import {
  formatDueDate,
  getDueDateTier,
  isAwaitingReviewTask,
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
  Sparkles,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import { useMemo, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { RectButton, Swipeable } from "react-native-gesture-handler";
import { useActiveAgentTaskIds, useAgents } from "../lib/use-agents";
import { useI18n } from "../lib/i18n";
import { normalizeTaskContexts } from "../lib/normalize-task-contexts";
import { cn } from "../lib/utils";
import {
  ENERGY_CLASSES,
  PRIORITY_CLASSES,
  TASK_STATUS_CLASSES,
  TONE_CLASSES,
} from "../styles/themes/classes";
import { Icon as UiIcon } from "./ui/icon";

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

const STATUS_LABEL: Record<TaskStatus, string> = {
  inbox: "Inbox",
  next: "Next",
  in_progress: "In progress",
  waiting: "Waiting",
  blocked: "Blocked",
  someday: "Someday",
  reference: "Reference",
  done: "Done",
  archived: "Archived",
};

const PRIORITY_DISPLAY: Record<
  TaskPriority,
  { Icon: LucideIcon; label: string }
> = {
  urgent: { Icon: ChevronsUp, label: "Urgent" },
  high: { Icon: ChevronUp, label: "High" },
  medium: { Icon: Minus, label: "Medium" },
  low: { Icon: ChevronDown, label: "Low" },
};

const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  { Icon: LucideIcon; label: string }
> = {
  high: { Icon: Zap, label: "High" },
  medium: { Icon: BatteryMedium, label: "Medium" },
  low: { Icon: Battery, label: "Low" },
};

function dueDateClassName(
  d: Date,
  closed: boolean,
): string {
  if (closed) return "text-muted-foreground";
  switch (getDueDateTier(d)) {
    case "overdue":
      return "text-due-overdue-foreground";
    case "today":
      return "text-due-today-foreground";
    case "this-week":
      return "text-foreground";
    default:
      return "text-muted-foreground";
  }
}

function CompleteAction() {
  return (
    <View className="flex-1 bg-complete-action">
      <RectButton
        style={{
          justifyContent: "center",
          alignItems: "flex-start",
          paddingLeft: 24,
          flex: 1,
        }}
      >
        <UiIcon
          as={Check}
          className="text-complete-action-foreground"
          size={22}
        />
      </RectButton>
    </View>
  );
}

function UncompleteAction() {
  return (
    <View className="flex-1 bg-info-solid">
      <RectButton
        style={{
          justifyContent: "center",
          alignItems: "flex-start",
          paddingLeft: 24,
          flex: 1,
        }}
      >
        <UiIcon
          as={Inbox}
          className="text-complete-action-foreground"
          size={22}
        />
      </RectButton>
    </View>
  );
}

function ArchiveAction() {
  return (
    <View className="flex-1 bg-warning-solid">
      <RectButton
        style={{
          justifyContent: "center",
          alignItems: "flex-end",
          paddingRight: 24,
          flex: 1,
        }}
      >
        <UiIcon
          as={Archive}
          className="text-complete-action-foreground"
          size={22}
        />
      </RectButton>
    </View>
  );
}

function DeleteAction() {
  return (
    <View className="flex-1 bg-destructive">
      <RectButton
        style={{
          justifyContent: "center",
          alignItems: "flex-end",
          paddingRight: 24,
          flex: 1,
        }}
      >
        <UiIcon
          as={Trash2}
          className="text-complete-action-foreground"
          size={22}
        />
      </RectButton>
    </View>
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
  // Two-stage destructive (left swipe): open → archive;
  // archived → delete.
  const swipeLeftHandler = task.status === "archived" ? onDelete : onArchive;
  const renderSwipeLeft =
    task.status === "archived" ? DeleteAction : ArchiveAction;
  // Two-stage complete (right swipe): non-done → done;
  // done → back to inbox.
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
  const { t } = useI18n();

  const status = task.status as TaskStatus;
  const isClosed = status === "done" || status === "archived";
  const awaitingReview = isAwaitingReviewTask(task);
  const statusClasses = TASK_STATUS_CLASSES[status];
  const priority = task.priority ?? null;
  const energy = task.energyLevel ?? null;
  // task.labels carries both kinds; contexts render below from
  // task.contexts so filter the labels strip to "label" only.
  const labels = filterLabelsByKind(task.labels, "label");
  const contexts = normalizeTaskContexts(task.contexts);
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
    !!activeAgentTask ||
    awaitingReview;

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
        className={cn(
          "border-l-4 px-4 py-3 bg-background active:bg-muted/20",
          awaitingReview ? "border-l-review" : "border-l-transparent",
        )}
      >
        {/* Top line: status pill · title (truncated) · due chip */}
        <View className="flex-row items-center gap-2">
          <View
            className={cn(
              "rounded-full border px-2 py-0.5",
              statusClasses.bg,
              statusClasses.border,
            )}
          >
            <Text
              className={cn("text-xs font-medium", statusClasses.text)}
            >
              {STATUS_LABEL[status]}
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
              <UiIcon
                as={Calendar}
                className={dueDateClassName(task.dueDate, isClosed)}
                size={12}
              />
              <Text
                className={cn("text-xs", dueDateClassName(task.dueDate, isClosed))}
              >
                {formatDueDate(task.dueDate)}
              </Text>
            </View>
          )}
        </View>

        {hasMeta && (
          <View className="flex-row flex-wrap items-center gap-1.5 mt-1.5">
            {awaitingReview && (
              <View className="flex-row items-center gap-1 rounded-full border border-review-border bg-review px-2 py-0.5">
                <UiIcon
                  as={Sparkles}
                  className="text-review-foreground"
                  size={11}
                />
                <Text className="text-review-foreground text-xs font-medium">
                  {t("task.list.reviewReady")}
                </Text>
              </View>
            )}
            {priority && (
              <View className="flex-row items-center gap-0.5">
                <UiIcon
                  as={PRIORITY_DISPLAY[priority].Icon}
                  className={PRIORITY_CLASSES[priority].text}
                  size={12}
                />
                <Text
                  className={cn("text-xs", PRIORITY_CLASSES[priority].text)}
                >
                  {PRIORITY_DISPLAY[priority].label}
                </Text>
              </View>
            )}
            {energy && (
              <View className="flex-row items-center gap-0.5">
                <UiIcon
                  as={ENERGY_DISPLAY[energy].Icon}
                  className={ENERGY_CLASSES[energy].text}
                  size={12}
                />
                <Text
                  className={cn("text-xs", ENERGY_CLASSES[energy].text)}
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
                className="rounded bg-info px-1.5 py-0.5"
              >
                <Text className="text-xs text-foreground">{c}</Text>
              </View>
            ))}
            {recurrenceLabel && (
              <View className="flex-row items-center gap-0.5 rounded bg-recurrence px-1.5 py-0.5">
                <UiIcon as={RotateCw} className="text-recurrence-foreground" size={11} />
                <Text className="text-recurrence-foreground text-xs">
                  {recurrenceLabel}
                </Text>
              </View>
            )}
            {assignee && (
              <View
                className="flex-row items-center gap-0.5 rounded-full border border-border bg-background px-2 py-0.5"
              >
                <UiIcon as={Bot} className="text-muted-foreground" size={11} />
                <Text className="text-xs text-muted-foreground">
                  @{assignee.name}
                </Text>
              </View>
            )}
            {activeAgentTask && (
              <View className={cn(
                "flex-row items-center gap-1 rounded-full border px-2 py-0.5",
                TONE_CLASSES.warning.bg,
                TONE_CLASSES.warning.border,
              )}>
                <UiIcon as={Loader2} className={TONE_CLASSES.warning.text} size={11} />
                <Text className={cn("text-xs", TONE_CLASSES.warning.text)}>
                  Running
                </Text>
              </View>
            )}
            {project && (
              <View className="flex-row items-center gap-0.5 ml-auto">
                <UiIcon as={Folder} className="text-muted-foreground" size={11} />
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
