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
import { useEffect, useMemo, useRef } from "react";
import { Animated, Pressable, Text, View } from "react-native";
import { RectButton, Swipeable } from "react-native-gesture-handler";
import { useActiveAgentTaskIds, useAgents } from "../lib/use-agents";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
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

const STATUS_LABEL_KEYS: Record<TaskStatus, TranslationKey> = {
  inbox: "task.status.inbox",
  next: "task.status.next",
  waiting: "task.status.waiting",
  in_progress: "task.status.in_progress",
  blocked: "task.status.blocked",
  someday: "task.status.someday",
  reference: "task.status.reference",
  done: "task.status.done",
  archived: "task.status.archived",
};

const ACTION_PANE_WIDTH = 96;
const SWIPE_FADE_OUT_MS = 150;
const SWIPE_FADE_IN_MS = 120;

type SwipeProgress = ReturnType<Animated.Value["interpolate"]>;
type SwipeDrag = ReturnType<Animated.Value["interpolate"]>;

function dueDateClassName(
  d: Date | string,
  closed: boolean,
): string {
  if (closed) return "text-muted-foreground";
  switch (getDueDateTier(d)) {
    case "overdue":
      return "text-danger-foreground";
    case "today":
      return "text-due-today-foreground";
    case "this-week":
      return "text-foreground";
    default:
      return "text-muted-foreground";
  }
}

function ActionPane({
  progress,
  dragX,
  side,
  toneClassName,
  Icon,
}: {
  progress: SwipeProgress;
  dragX: SwipeDrag;
  side: "left" | "right";
  toneClassName: string;
  Icon: LucideIcon;
}) {
  const iconOpacity = progress.interpolate({
    inputRange: [0, 0.55, 1],
    outputRange: [0.35, 0.82, 1],
    extrapolate: "clamp",
  });
  const iconScale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.82, 1],
    extrapolate: "clamp",
  });
  const iconTranslateX = dragX.interpolate({
    inputRange:
      side === "left" ? [0, ACTION_PANE_WIDTH] : [-ACTION_PANE_WIDTH, 0],
    outputRange: side === "left" ? [-12, 0] : [0, 12],
    extrapolate: "clamp",
  });

  return (
    <View
      className={cn("justify-center", toneClassName)}
      style={{ width: ACTION_PANE_WIDTH }}
    >
      <RectButton
        style={{
          alignItems: side === "left" ? "flex-start" : "flex-end",
          flex: 1,
          justifyContent: "center",
          paddingLeft: side === "left" ? 24 : 0,
          paddingRight: side === "right" ? 24 : 0,
        }}
      >
        <Animated.View
          style={{
            opacity: iconOpacity,
            transform: [
              { translateX: iconTranslateX },
              { scale: iconScale },
            ],
          }}
        >
          <UiIcon
            as={Icon}
            className="text-complete-action-foreground"
            size={22}
          />
        </Animated.View>
      </RectButton>
    </View>
  );
}

function CompleteAction(progress: SwipeProgress, dragX: SwipeDrag) {
  return (
    <ActionPane
      progress={progress}
      dragX={dragX}
      side="left"
      toneClassName="bg-complete-action"
      Icon={Check}
    />
  );
}

function UncompleteAction(progress: SwipeProgress, dragX: SwipeDrag) {
  return (
    <ActionPane
      progress={progress}
      dragX={dragX}
      side="left"
      toneClassName="bg-info-solid"
      Icon={Inbox}
    />
  );
}

function ArchiveAction(progress: SwipeProgress, dragX: SwipeDrag) {
  return (
    <ActionPane
      progress={progress}
      dragX={dragX}
      side="right"
      toneClassName="bg-warning-solid"
      Icon={Archive}
    />
  );
}

function DeleteAction(progress: SwipeProgress, dragX: SwipeDrag) {
  return (
    <ActionPane
      progress={progress}
      dragX={dragX}
      side="right"
      toneClassName="bg-destructive"
      Icon={Trash2}
    />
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
  const rowOpacity = useRef(new Animated.Value(1)).current;
  const swipeActionInFlightRef = useRef(false);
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
    router.push({
      pathname: "/tasks/[id]",
      params: { id: task.id },
    });
  }

  function runSwipeAction(handler: (() => void) | undefined) {
    if (!handler) return;
    if (swipeActionInFlightRef.current) return;
    swipeActionInFlightRef.current = true;
    Animated.timing(rowOpacity, {
      toValue: 0,
      duration: SWIPE_FADE_OUT_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) {
        swipeActionInFlightRef.current = false;
        return;
      }
      handler();
      requestAnimationFrame(() => {
        swipeRef.current?.reset();
        Animated.timing(rowOpacity, {
          toValue: 1,
          duration: SWIPE_FADE_IN_MS,
          useNativeDriver: true,
        }).start(() => {
          swipeActionInFlightRef.current = false;
        });
      });
    });
  }

  useEffect(() => {
    return () => {
      rowOpacity.stopAnimation();
    };
  }, [rowOpacity]);

  return (
    <Animated.View style={{ opacity: rowOpacity }}>
      <Swipeable
        ref={swipeRef}
        friction={1.35}
        leftThreshold={56}
        rightThreshold={56}
        dragOffsetFromLeftEdge={12}
        dragOffsetFromRightEdge={12}
        overshootLeft={false}
        overshootRight={false}
        useNativeAnimations
        animationOptions={{
          restDisplacementThreshold: 0.6,
          restSpeedThreshold: 2,
        }}
        renderLeftActions={
          swipeRightHandler
            ? (progress, dragX) => renderSwipeRight(progress, dragX)
            : undefined
        }
        renderRightActions={
          swipeLeftHandler
            ? (progress, dragX) => renderSwipeLeft(progress, dragX)
            : undefined
        }
        onSwipeableOpen={(direction) => {
          runSwipeAction(
            direction === "left" ? swipeRightHandler : swipeLeftHandler,
          );
        }}
      >
        <Pressable
          onPress={handleRowPress}
          className={cn(
            "border-l-4 px-4 py-4 bg-background active:bg-muted/20",
            awaitingReview ? "border-l-review" : "border-l-transparent",
          )}
        >
          {/* Top line: status pill · title (truncated) · due chip */}
          <View className="flex-row items-center gap-2">
            <View
              className={cn(
                "rounded-full border px-2.5 py-1",
                statusClasses.bg,
                statusClasses.border,
              )}
            >
              <Text
                className={cn("text-sm font-medium", statusClasses.text)}
              >
                {t(STATUS_LABEL_KEYS[status])}
              </Text>
            </View>
            <Text
              className={
                isClosed
                  ? "flex-1 text-muted-foreground text-lg leading-6 line-through"
                  : "flex-1 text-foreground text-lg leading-6"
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
                  size={14}
                />
                <Text
                  className={cn("text-sm", dueDateClassName(task.dueDate, isClosed))}
                >
                  {formatDueDate(task.dueDate)}
                </Text>
              </View>
            )}
          </View>

          {hasMeta && (
            <View className="flex-row flex-wrap items-center gap-2 mt-2">
              {awaitingReview && (
                <View className="flex-row items-center gap-1 rounded-full border border-review-border bg-review px-2.5 py-1">
                  <UiIcon
                    as={Sparkles}
                    className="text-review-foreground"
                    size={13}
                  />
                  <Text className="text-review-foreground text-sm font-medium">
                    {t("task.list.reviewReady")}
                  </Text>
                </View>
              )}
              {priority && (
                <View className="flex-row items-center gap-1">
                  <UiIcon
                    as={PRIORITY_DISPLAY[priority].Icon}
                    className={PRIORITY_CLASSES[priority].text}
                    size={14}
                  />
                  <Text
                    className={cn("text-sm", PRIORITY_CLASSES[priority].text)}
                  >
                    {PRIORITY_DISPLAY[priority].label}
                  </Text>
                </View>
              )}
              {energy && (
                <View className="flex-row items-center gap-1">
                  <UiIcon
                    as={ENERGY_DISPLAY[energy].Icon}
                    className={ENERGY_CLASSES[energy].text}
                    size={14}
                  />
                  <Text
                    className={cn("text-sm", ENERGY_CLASSES[energy].text)}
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
                    className="rounded px-2 py-1"
                    style={
                      hex
                        ? { backgroundColor: `${hex}4d` }
                        : undefined
                    }
                  >
                    <Text
                      className={
                        hex ? "text-sm text-foreground" : "text-sm text-muted-foreground"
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
                  className="rounded bg-info px-2 py-1"
                >
                  <Text className="text-sm text-foreground">{c}</Text>
                </View>
              ))}
              {recurrenceLabel && (
                <View className="flex-row items-center gap-1 rounded bg-recurrence px-2 py-1">
                  <UiIcon as={RotateCw} className="text-recurrence-foreground" size={13} />
                  <Text className="text-recurrence-foreground text-sm">
                    {recurrenceLabel}
                  </Text>
                </View>
              )}
              {assignee && (
                <View
                  className="flex-row items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1"
                >
                  <UiIcon as={Bot} className="text-muted-foreground" size={13} />
                  <Text className="text-sm text-muted-foreground">
                    @{assignee.name}
                  </Text>
                </View>
              )}
              {activeAgentTask && (
                <View className={cn(
                  "flex-row items-center gap-1 rounded-full border px-2.5 py-1",
                  TONE_CLASSES.warning.bg,
                  TONE_CLASSES.warning.border,
                )}>
                  <UiIcon as={Loader2} className={TONE_CLASSES.warning.text} size={13} />
                  <Text className={cn("text-sm", TONE_CLASSES.warning.text)}>
                    Running
                  </Text>
                </View>
              )}
              {project && (
                <View className="flex-row items-center gap-1 ml-auto">
                  <UiIcon as={Folder} className="text-muted-foreground" size={13} />
                  <Text
                    className="text-sm text-muted-foreground"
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
    </Animated.View>
  );
}
