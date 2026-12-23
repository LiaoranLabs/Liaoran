import { useSpaceSnapshot } from "../stores/space-store";
import { useTaskFieldAnimation } from "../hooks/use-task-field-animation";
import { TaskFieldHighlight } from "./task-field-highlight";
import { USE_NATIVE_DRIVER } from "../lib/animation";
import { LiaoranIcon } from "./logo-mark";
import type { Task, TaskPriority, TaskStatus } from "@liaoran/shared";
import {
  formatDueDate,
  isOverdueTask,
  formatRecurrenceLabel,
  getDueDateTier,
  isAwaitingReviewTask,
  resolveChipHex,
} from "@liaoran/shared";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import { buildTaskStatusPatch } from "@liaoran/shared/util/task-status-patch";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";
import {
  Hourglass,
  Archive,
  AtSign,
  Battery,
  BellRing,
  BatteryMedium,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Folder,
  Inbox,
  Minus,
  RotateCw,
  Tag,
  Trash2,
  UserRound,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewInstance,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  PanGestureHandler,
  State,
  type PanGestureHandlerEventPayload,
  type PanGestureHandlerStateChangeEvent,
} from "react-native-gesture-handler";
import { useReducedMotion } from "react-native-reanimated";
import { useOrganizationPeople } from "../lib/use-organization-people";
import { useActiveAgentTaskIds, useAgents } from "../lib/use-agents";
import { playImpact } from "../lib/haptics";
import { useI18n } from "../lib/i18n";
import { useTaskWorkspace } from "../lib/task-workspace";
import type { TranslationKey } from "../locales";
import { cn } from "../lib/utils";
import {
  ENERGY_CLASSES,
  PRIORITY_CLASSES,
  TASK_STATUS_CLASSES,
  TASK_STATUS_HALO_CLASSES,
  TONE_CLASSES,
} from "../styles/themes/classes";
import { InlineMarkdown } from "./inline-markdown";
import { listAgentRunPill } from "@liaoran/shared/agent/run-indicator";
import { RUN_INDICATOR_ICONS } from "./agent-run-indicator";
import { REORDER_PICKUP_LONG_PRESS_MS } from "./reorderable-task-common";
import { Icon as UiIcon } from "./ui/icon";
import {
  createTaskRowSwipeActionCommitter,
  TASK_ROW_SWIPE_ACTION_FALLBACK_MS,
} from "./task-row-swipe-action";

interface TaskRowProps {
  task: Task;
  onPress?: () => void;

  onComplete?: () => Promise<boolean>;

  onUncomplete?: () => Promise<boolean>;

  onArchive?: () => Promise<boolean>;

  onDelete?: () => void;
  animateCompleteExit?: boolean;
  animateUncompleteExit?: boolean;
  animateArchiveExit?: boolean;
  animateDeleteExit?: boolean;

  onLongPress?: () => void;
}

const PRIORITY_DISPLAY: Record<
  TaskPriority,
  { Icon: LucideIcon; labelKey: TranslationKey }
> = {
  urgent: { Icon: ChevronsUp, labelKey: "task.priority.urgent" },
  high: { Icon: ChevronUp, labelKey: "task.priority.high" },
  medium: { Icon: Minus, labelKey: "task.priority.medium" },
  low: { Icon: ChevronDown, labelKey: "task.priority.low" },
};

const ENERGY_DISPLAY: Record<
  NonNullable<Task["energyLevel"]>,
  { Icon: LucideIcon; labelKey: TranslationKey }
> = {
  high: { Icon: Zap, labelKey: "task.energy.high" },
  medium: { Icon: BatteryMedium, labelKey: "task.energy.medium" },
  low: { Icon: Battery, labelKey: "task.energy.low" },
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

const SWIPE_OPEN_TRAVEL = 1.7 * ACTION_PANE_WIDTH;

const swipeGain = Easing.poly(4);
const SWIPE_EASE_SAMPLES = [0, 0.25, 0.5, 0.75, 0.875, 1];

const mirrorSwipeRange = (side: number[]) => [
  ...side
    .slice(1)
    .reverse()
    .map((v) => -v),
  ...side,
];
const SWIPE_INPUT_RANGE = mirrorSwipeRange(
  SWIPE_EASE_SAMPLES.map((t) => t * SWIPE_OPEN_TRAVEL),
);
const SWIPE_OUTPUT_RANGE = mirrorSwipeRange(
  SWIPE_EASE_SAMPLES.map((t) => swipeGain(t) * ACTION_PANE_WIDTH),
);
const SWIPE_ACTION_THRESHOLD = 80;
const SWIPE_SETTLE_MS = 90;
const TASK_ROW_EXIT_CONTENT_MS = 140;
const TASK_ROW_EXIT_COLLAPSE_MS = 260;
const TASK_ROW_LONG_PRESS_DELAY_MS = REORDER_PICKUP_LONG_PRESS_MS;
const TASK_ROW_SWIPE_FAIL_OFFSET_Y: [number, number] = [-16, 16];
const TASK_ROW_SWIPE_ACTIVE_OFFSET_X: [number, number] = [-28, 28];
type SwipeActionSide = "left" | "right";
type SwipeActionRevealMode = "clipped" | "native";
const TASK_ROW_SWIPE_ACTION_REVEAL_MODE: SwipeActionRevealMode =
  Platform.OS === "web" ? "clipped" : "native";

const TASK_ROW_SWIPE_PAN_GESTURE_PROPS = {
  activeOffsetX: TASK_ROW_SWIPE_ACTIVE_OFFSET_X,
};

let taskRowSwipeArmedTaskId: string | null = null;
const taskRowSwipeArmedListeners = new Set<() => void>();

function getTaskRowSwipeArmedTaskId() {
  return taskRowSwipeArmedTaskId;
}

function subscribeTaskRowSwipeArmedTask(listener: () => void) {
  taskRowSwipeArmedListeners.add(listener);
  return () => taskRowSwipeArmedListeners.delete(listener);
}

function setTaskRowSwipeArmedTaskId(taskId: string | null) {
  if (taskRowSwipeArmedTaskId === taskId) return;
  taskRowSwipeArmedTaskId = taskId;
  for (const listener of taskRowSwipeArmedListeners) listener();
}

function clearTaskRowSwipeArmedTaskId(taskId: string) {
  if (taskRowSwipeArmedTaskId !== taskId) return;
  setTaskRowSwipeArmedTaskId(null);
}

function useTaskRowSwipeArmed(taskId: string) {
  return useSyncExternalStore(
    subscribeTaskRowSwipeArmedTask,
    () => taskRowSwipeArmedTaskId === taskId,
    () => taskRowSwipeArmedTaskId === taskId,
  );
}

interface ActiveSwipeReveal {
  taskId: string;
  rect: { x: number; y: number; width: number; height: number } | null;
  confirm: () => void;
  dismiss: () => void;
}

let activeSwipeReveal: ActiveSwipeReveal | null = null;
const activeSwipeRevealListeners = new Set<() => void>();

function getActiveSwipeReveal() {
  return activeSwipeReveal;
}

function subscribeActiveSwipeReveal(listener: () => void) {
  activeSwipeRevealListeners.add(listener);
  return () => activeSwipeRevealListeners.delete(listener);
}

function setActiveSwipeReveal(next: ActiveSwipeReveal | null) {
  activeSwipeReveal = next;
  for (const listener of activeSwipeRevealListeners) listener();
}

function clearActiveSwipeReveal(taskId: string) {
  if (activeSwipeReveal?.taskId !== taskId) return;
  setActiveSwipeReveal(null);
}

function useActiveSwipeReveal() {
  return useSyncExternalStore(
    subscribeActiveSwipeReveal,
    getActiveSwipeReveal,
    getActiveSwipeReveal,
  );
}

export function TaskSwipeRevealOverlay() {
  const reveal = useActiveSwipeReveal();
  if (!reveal) return null;
  const { rect, confirm, dismiss } = reveal;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable style={StyleSheet.absoluteFill} onPressIn={dismiss} />
      {rect && (
        <Pressable
          accessibilityRole="button"
          onPress={confirm}
          style={{
            position: "absolute",
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}
    </View>
  );
}

function dueDateClassName(d: Date | string, closed: boolean): string {
  if (closed) return "text-muted-foreground";
  switch (getDueDateTier(d)) {
    case "overdue":
      return "text-danger-foreground";
    case "this-week":
      return "text-foreground";
    default:
      return "text-muted-foreground";
  }
}

function ActionPane({
  side,
  toneClassName,
  Icon,
}: {
  side: "left" | "right";
  toneClassName: string;
  Icon: LucideIcon;
}) {
  return (
    <View
      pointerEvents="none"
      className={cn(
        "absolute inset-y-0 justify-center",
        side === "left" ? "left-0 items-start pl-6" : "right-0 items-end pr-6",
        toneClassName,
      )}
      style={{ width: ACTION_PANE_WIDTH }}
    >
      <UiIcon as={Icon} className="text-complete-action-foreground" size={22} />
    </View>
  );
}

function CompleteAction() {
  return (
    <ActionPane side="left" toneClassName="bg-complete-action" Icon={Check} />
  );
}

function UncompleteAction() {
  return <ActionPane side="left" toneClassName="bg-info-solid" Icon={Inbox} />;
}

function ArchiveAction() {
  return (
    <ActionPane side="right" toneClassName="bg-warning-solid" Icon={Archive} />
  );
}

function DeleteAction() {
  return (
    <ActionPane side="right" toneClassName="bg-destructive" Icon={Trash2} />
  );
}

function TaskProjectScopeChip({
  projectName,
  sectionTitle,
}: {
  projectName: string;
  sectionTitle: string | null;
}) {
  return (
    <View
      className="max-w-[220px] shrink-0 flex-row items-center overflow-hidden"
      testID="task-row-project-scope-chip"
    >
      <UiIcon as={Folder} className="mr-1 text-muted-foreground/70" size={14} />
      <Text
        className="min-w-0 shrink text-xs leading-[18px] text-muted-foreground"
        numberOfLines={1}
      >
        {projectName}
      </Text>
      {sectionTitle && (
        <>
          <Text
            className="mx-1 shrink-0 text-xs leading-[18px] text-muted-foreground/70"
            testID="task-row-project-scope-separator"
          >
            /
          </Text>
          <Text
            className="min-w-0 shrink text-xs leading-[18px] text-muted-foreground"
            numberOfLines={1}
          >
            {sectionTitle}
          </Text>
        </>
      )}
    </View>
  );
}

function getSwipeActionVisibility({
  swipeArmed,
  confirmingSwipeSide,
  clippedSwipeActionSide,
  hasRightAction,
  hasLeftAction,
}: {
  swipeArmed: boolean;
  confirmingSwipeSide: SwipeActionSide | null;
  clippedSwipeActionSide: SwipeActionSide | null;
  hasRightAction: boolean;
  hasLeftAction: boolean;
}) {
  if (TASK_ROW_SWIPE_ACTION_REVEAL_MODE === "native") {
    const showNativePanes = swipeArmed || confirmingSwipeSide !== null;
    return {
      right:
        hasRightAction &&
        showNativePanes &&
        (confirmingSwipeSide === null || confirmingSwipeSide === "right"),
      left:
        hasLeftAction &&
        showNativePanes &&
        (confirmingSwipeSide === null || confirmingSwipeSide === "left"),
    };
  }

  const visibleSide = confirmingSwipeSide ?? clippedSwipeActionSide;
  return {
    right: hasRightAction && visibleSide === "right",
    left: hasLeftAction && visibleSide === "left",
  };
}

function createSwipeActionRevealGestureListener(
  setRevealTranslation: (translationX: number) => void,
) {
  if (TASK_ROW_SWIPE_ACTION_REVEAL_MODE === "native") return undefined;
  return (e: { nativeEvent: PanGestureHandlerEventPayload }) => {
    setRevealTranslation(e.nativeEvent.translationX);
  };
}

function resetSwipeActionReveal(
  setRevealTranslation: (translationX: number) => void,
) {
  if (TASK_ROW_SWIPE_ACTION_REVEAL_MODE === "native") return;
  setRevealTranslation(0);
}

function previewConfirmedSwipeActionReveal(
  side: SwipeActionSide,
  setRevealTranslation: (translationX: number) => void,
) {
  if (TASK_ROW_SWIPE_ACTION_REVEAL_MODE === "native") return;

  const revealTranslation =
    side === "right" ? SWIPE_OPEN_TRAVEL : -SWIPE_OPEN_TRAVEL;
  setRevealTranslation(revealTranslation);
}

function renderSwipeActionReveal(
  side: SwipeActionSide,
  revealWidth: number,
  renderAction: () => ReactNode,
) {
  if (TASK_ROW_SWIPE_ACTION_REVEAL_MODE === "native") return renderAction();
  return (
    <View
      pointerEvents="none"
      className={
        side === "right"
          ? "absolute inset-y-0 left-0 overflow-hidden"
          : "absolute inset-y-0 right-0 overflow-hidden"
      }
      style={{ width: revealWidth }}
    >
      {renderAction()}
    </View>
  );
}

export function TaskRow(props: TaskRowProps) {
  const { space } = useSpaceSnapshot();
  const readOnly = space?.role === "viewer";
  const { openTask, taskId } = useTaskWorkspace();
  return (
    <TaskRowContent
      {...props}
      onComplete={readOnly ? undefined : props.onComplete}
      onUncomplete={readOnly ? undefined : props.onUncomplete}
      onArchive={readOnly ? undefined : props.onArchive}
      onDelete={readOnly ? undefined : props.onDelete}
      onLongPress={readOnly ? undefined : props.onLongPress}
      openTask={openTask}
      selected={taskId === props.task.id}
    />
  );
}

const TaskRowContent = memo(function TaskRowContent({
  task,
  onPress,
  onComplete,
  onUncomplete,
  onArchive,
  onDelete,
  animateCompleteExit,
  animateUncompleteExit,
  animateArchiveExit,
  animateDeleteExit,
  onLongPress,
  openTask,
  selected,
}: TaskRowProps & { openTask: (taskId: string) => void; selected: boolean }) {
  const swipeTranslateX = useRef(new Animated.Value(0)).current;

  const armPulseScale = useRef(new Animated.Value(1)).current;
  const rowExitContentProgress = useRef(new Animated.Value(1)).current;
  const rowExitProgress = useRef(new Animated.Value(1)).current;

  const swipeRevealedRef = useRef(false);

  const swipeCommitStartedRef = useRef(false);
  const rowExitInFlightRef = useRef(false);
  const swipePointerHeldRef = useRef(false);
  const swipePanTrackingRef = useRef(false);
  const swipeArmedRef = useRef(false);
  const swipeRevealSideRef = useRef<SwipeActionSide | null>(null);
  const swipeRevealWidthRef = useRef(0);

  const rowFrameRef = useRef<ViewInstance>(null);
  const [swipeVisualStatus, setSwipeVisualStatus] = useState<TaskStatus | null>(
    null,
  );
  const [confirmingSwipeSide, setConfirmingSwipeSide] =
    useState<SwipeActionSide | null>(null);
  const [swipeRevealSide, setSwipeRevealSide] =
    useState<SwipeActionSide | null>(null);
  const [swipeActionRevealWidth, setSwipeActionRevealWidth] = useState(0);
  const [rowMeasuredHeight, setRowMeasuredHeight] = useState(0);
  const [rowExiting, setRowExiting] = useState(false);

  const [pressed, setPressed] = useState(false);
  const reducedMotion = useReducedMotion();
  const rawStatus = task.status as TaskStatus;
  const status = swipeVisualStatus ?? rawStatus;
  const swipeArmed = useTaskRowSwipeArmed(task.id);

  const swipeLeftHandler = rawStatus === "archived" ? onDelete : onArchive;
  const renderSwipeLeft =
    rawStatus === "archived" ? DeleteAction : ArchiveAction;

  const swipeRightHandler = rawStatus === "done" ? onUncomplete : onComplete;
  const renderSwipeRight =
    rawStatus === "done" ? UncompleteAction : CompleteAction;
  const swipeActionVisibility = getSwipeActionVisibility({
    swipeArmed,
    confirmingSwipeSide,
    clippedSwipeActionSide: swipeRevealSide,
    hasRightAction: swipeRightHandler != null,
    hasLeftAction: swipeLeftHandler != null,
  });

  const { data: agents } = useAgents();
  const { data: members } = useOrganizationPeople();
  const { data: activeAgentTaskIds } = useActiveAgentTaskIds();
  const { data: projects } = useProjects(true);
  const { data: sections } = useSections(task.projectId ?? null, {
    includeArchived: true,
  });
  const { t, locale } = useI18n();

  const isClosed = status === "done" || status === "archived";
  const awaitingReview = isAwaitingReviewTask(task);
  const statusClasses = TASK_STATUS_CLASSES[status];
  const priority = task.priority ?? null;
  const energy = task.energyLevel ?? null;
  const labels = useMemo(
    () => filterLabelsByKind(task.labels, "label"),
    [task.labels],
  );
  const contexts = useMemo(
    () => contextNamesFromLabels(task.labels),
    [task.labels],
  );
  const projectScope = useMemo(() => {
    if (!task.projectId) return null;
    const project = projects.find((p) => p.id === task.projectId);
    if (!project) return null;
    const sectionTitle =
      task.sectionId == null
        ? null
        : (sections?.find((s) => s.id === task.sectionId)?.title ?? null);
    const projectScopeLabel =
      sectionTitle == null ? project.name : `${project.name}/${sectionTitle}`;
    return { projectName: project.name, projectScopeLabel, sectionTitle };
  }, [projects, sections, task.projectId, task.sectionId]);
  const assignee = useMemo(
    () =>
      task.assigneeId
        ? (members?.find((member) => member.id === task.assigneeId) ??
          agents?.find((a) => a.id === task.assigneeId))
        : undefined,
    [task.assigneeId, agents, members],
  );
  const activeAgentTask = activeAgentTaskIds?.get(task.id) ?? null;
  const recurrence = status === "someday" ? null : task.recurrence;
  const recurrenceLabel = recurrence
    ? formatRecurrenceLabel(recurrence, t)
    : null;
  const rowDate = task.dueDate ?? null;
  const dueTime = rowDate?.getTime();
  const statusAnimation = useTaskFieldAnimation(status);
  const dueDateAnimation = useTaskFieldAnimation(dueTime);
  const rowDateClassName =
    rowDate == null
      ? "text-recurrence-foreground"
      : dueDateClassName(rowDate, isClosed);
  const showDateRepeatChip = rowDate != null || recurrenceLabel != null;

  const agentPill = activeAgentTask
    ? listAgentRunPill(activeAgentTask.status)
    : null;
  const showOverdue =
    !isClosed && !agentPill?.hidesOverdue && isOverdueTask(task, new Date());

  const hasMeta =
    showDateRepeatChip ||
    contexts.length > 0 ||
    labels.length > 0 ||
    priority !== null ||
    energy !== null ||
    !!projectScope?.projectScopeLabel ||
    !!assignee ||
    !!agentPill;

  const clampedSwipeTranslateX = useMemo(
    () =>
      swipeTranslateX.interpolate({
        inputRange: SWIPE_INPUT_RANGE,
        outputRange: SWIPE_OUTPUT_RANGE,
        extrapolate: "clamp",
      }),
    [swipeTranslateX],
  );
  const handleSwipeGesture = Animated.event<PanGestureHandlerEventPayload>(
    [{ nativeEvent: { translationX: swipeTranslateX } }],
    {
      listener: createSwipeActionRevealGestureListener(
        setSwipeActionRevealState,
      ),
      useNativeDriver: USE_NATIVE_DRIVER,
    },
  );
  const rowExitHeight =
    rowMeasuredHeight > 0
      ? rowExitProgress.interpolate({
          inputRange: [0, 1],
          outputRange: [0, rowMeasuredHeight],
        })
      : undefined;
  const rowExitContentTranslateY = rowExitContentProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-6, 0],
  });

  function handleRowLayout(e: LayoutChangeEvent) {
    if (rowExitInFlightRef.current) return;
    const nextHeight = e.nativeEvent.layout.height;
    if (nextHeight > 0 && nextHeight !== rowMeasuredHeight) {
      setRowMeasuredHeight(nextHeight);
    }
  }

  function resetSwipeTranslation(onComplete?: () => void) {
    resetSwipeActionReveal(setSwipeActionRevealState);
    Animated.spring(swipeTranslateX, {
      toValue: 0,
      friction: 8,
      tension: 90,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start(({ finished }) => {
      if (finished) onComplete?.();
    });
  }

  function setSwipeArmedState(next: boolean) {
    const wasArmed = swipeArmedRef.current;
    swipeArmedRef.current = next;
    if (next) {
      if (!wasArmed) playArmFeedback();
      setTaskRowSwipeArmedTaskId(task.id);
      return;
    }
    clearTaskRowSwipeArmedTaskId(task.id);
  }

  function disarmSwipeGestures() {
    swipePointerHeldRef.current = false;
    swipePanTrackingRef.current = false;

    if (swipeRevealedRef.current) return;
    setSwipeArmedState(false);
    setConfirmingSwipeSide(null);
    resetSwipeTranslation();
  }

  function setSwipeActionRevealState(translationX: number) {
    const nextSide =
      translationX > 0 ? "right" : translationX < 0 ? "left" : null;

    const nextWidth =
      nextSide === null
        ? 0
        : Math.round(
            ACTION_PANE_WIDTH *
              swipeGain(
                Math.min(1, Math.abs(translationX) / SWIPE_OPEN_TRAVEL),
              ),
          );
    if (
      swipeRevealSideRef.current === nextSide &&
      swipeRevealWidthRef.current === nextWidth
    ) {
      return;
    }
    swipeRevealSideRef.current = nextSide;
    swipeRevealWidthRef.current = nextWidth;
    setSwipeRevealSide(nextSide);
    setSwipeActionRevealWidth(nextWidth);
  }

  function scheduleSwipeDisarm() {
    if (!swipeArmedRef.current) return;
    if (swipePointerHeldRef.current || swipePanTrackingRef.current) return;
    disarmSwipeGestures();
  }

  function handleRowPress() {
    if (confirmingSwipeSide !== null) {
      closeSwipeReveal();
      return;
    }
    if (swipeArmed) {
      disarmSwipeGestures();
      return;
    }
    if (onPress) {
      onPress();
      return;
    }
    openTask(task.id);
  }

  function playArmFeedback() {
    playImpact();
    armPulseScale.stopAnimation();
    armPulseScale.setValue(1);
    Animated.sequence([
      Animated.timing(armPulseScale, {
        toValue: 1.03,
        duration: 80,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(armPulseScale, {
        toValue: 1,
        duration: 110,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]).start();
  }

  function handleRowPressIn() {
    setPressed(true);
    swipePointerHeldRef.current = true;
  }

  function handleRowPressOut() {
    setPressed(false);
    if (swipePanTrackingRef.current) return;
    swipePointerHeldRef.current = false;
    scheduleSwipeDisarm();
  }

  function handleSwipeStateChange(e: PanGestureHandlerStateChangeEvent) {
    const { oldState, state, translationX } = e.nativeEvent;
    if (state === State.BEGAN) {
      swipePointerHeldRef.current = true;
      swipePanTrackingRef.current = true;
      return;
    }
    if (state === State.ACTIVE) {
      swipePointerHeldRef.current = true;
      swipePanTrackingRef.current = true;
      setSwipeArmedState(true);
      return;
    }
    if (oldState !== State.ACTIVE) {
      swipePointerHeldRef.current = false;
      swipePanTrackingRef.current = false;
      return;
    }
    swipePointerHeldRef.current = false;
    swipePanTrackingRef.current = false;

    const side: SwipeActionSide | null =
      translationX >= SWIPE_ACTION_THRESHOLD
        ? "right"
        : translationX <= -SWIPE_ACTION_THRESHOLD
          ? "left"
          : null;
    if (side) {
      revealSwipeAction(side);
      return;
    }
    resetSwipeTranslation();
    scheduleSwipeDisarm();
  }

  function getSwipeActionPreviewStatus(
    side: SwipeActionSide,
  ): TaskStatus | null {
    if (side === "right") {
      return (
        buildTaskStatusPatch(task, rawStatus === "done" ? "inbox" : "done")
          .status ?? null
      );
    }
    if (rawStatus === "archived") return null;
    return "archived";
  }

  function getSwipeActionShouldExit(side: SwipeActionSide): boolean {
    if (side === "right") {
      return (
        (rawStatus === "done" ? animateUncompleteExit : animateCompleteExit) ===
        true
      );
    }
    return (
      (rawStatus === "archived" ? animateDeleteExit : animateArchiveExit) ===
      true
    );
  }

  function runTaskRowExitAnimation(onComplete: () => void) {
    if (rowExitInFlightRef.current) return;
    rowExitContentProgress.setValue(1);
    rowExitProgress.setValue(1);
    rowExitInFlightRef.current = true;
    setRowExiting(true);
    Animated.parallel([
      Animated.timing(rowExitContentProgress, {
        toValue: 0,
        duration: TASK_ROW_EXIT_CONTENT_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(rowExitProgress, {
        toValue: 0,
        duration: TASK_ROW_EXIT_COLLAPSE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start(({ finished }) => {
      rowExitInFlightRef.current = false;
      if (finished) {
        onComplete();
        return;
      }
      setRowExiting(false);
      rowExitContentProgress.setValue(1);
      rowExitProgress.setValue(1);
      resetSwipeTranslation();
    });
  }

  function getSwipeHandler(
    side: SwipeActionSide,
  ): (() => Promise<boolean> | void) | undefined {
    return side === "right" ? swipeRightHandler : swipeLeftHandler;
  }

  function clearSwipeRevealFlags() {
    swipeCommitStartedRef.current = false;
    swipeRevealedRef.current = false;
    setConfirmingSwipeSide(null);
    clearActiveSwipeReveal(task.id);
  }

  function revealSwipeAction(side: SwipeActionSide) {
    const handler = getSwipeHandler(side);
    if (!handler) {
      resetSwipeTranslation();
      scheduleSwipeDisarm();
      return;
    }
    if (!swipeArmedRef.current) {
      resetSwipeTranslation();
      return;
    }
    if (swipeRevealedRef.current) return;
    swipeRevealedRef.current = true;
    setConfirmingSwipeSide(side);
    previewConfirmedSwipeActionReveal(side, setSwipeActionRevealState);
    Animated.timing(swipeTranslateX, {
      toValue: side === "right" ? SWIPE_OPEN_TRAVEL : -SWIPE_OPEN_TRAVEL,
      duration: SWIPE_SETTLE_MS,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();

    const publishReveal = (rect: ActiveSwipeReveal["rect"]) =>
      setActiveSwipeReveal({
        taskId: task.id,
        rect,
        confirm: () => commitSwipeAction(side),
        dismiss: () => closeSwipeReveal(),
      });
    publishReveal(null);
    rowFrameRef.current?.measureInWindow((x, y, width, height) => {
      publishReveal({
        x: side === "right" ? x : x + width - ACTION_PANE_WIDTH,
        y,
        width: ACTION_PANE_WIDTH,
        height,
      });
    });
  }

  function commitSwipeAction(side: SwipeActionSide) {
    const handler = getSwipeHandler(side);
    if (!handler || swipeCommitStartedRef.current) return;
    swipeCommitStartedRef.current = true;
    const previewStatus = getSwipeActionPreviewStatus(side);
    const shouldExit = !reducedMotion && getSwipeActionShouldExit(side);
    const completeSwipeAction = createTaskRowSwipeActionCommitter(() => {
      clearSwipeRevealFlags();
      const saved = handler();
      if (!saved) return;
      void saved.then((ok) => {
        if (ok) return;
        setSwipeVisualStatus(null);
        setRowExiting(false);
        rowExitContentProgress.setValue(1);
        rowExitProgress.setValue(1);
      });
    }, TASK_ROW_SWIPE_ACTION_FALLBACK_MS);
    if (previewStatus) setSwipeVisualStatus(previewStatus);
    setSwipeArmedState(false);
    if (shouldExit) {
      runTaskRowExitAnimation(() => {
        completeSwipeAction.commit();
      });
      return;
    }
    resetSwipeTranslation(() => {
      completeSwipeAction.commit();
    });
  }

  function closeSwipeReveal() {
    clearSwipeRevealFlags();
    setSwipeArmedState(false);
    resetSwipeTranslation();
  }

  useEffect(() => {
    return () => {
      clearTaskRowSwipeArmedTaskId(task.id);
      swipeTranslateX.stopAnimation();
      armPulseScale.stopAnimation();
      rowExitContentProgress.stopAnimation();
      rowExitProgress.stopAnimation();
    };
  }, [
    armPulseScale,
    rowExitContentProgress,
    rowExitProgress,
    swipeTranslateX,
    task.id,
  ]);

  useEffect(() => {
    setSwipeVisualStatus(null);
    rowExitInFlightRef.current = false;
    setRowExiting(false);
    rowExitContentProgress.setValue(1);
    rowExitProgress.setValue(1);
  }, [dueTime, rowExitContentProgress, rowExitProgress, task.id, task.status]);

  useEffect(() => {
    if (swipeVisualStatus !== null && rawStatus === swipeVisualStatus) {
      setSwipeVisualStatus(null);
    }
  }, [rawStatus, swipeVisualStatus]);

  useEffect(() => {
    swipeArmedRef.current = swipeArmed;
    if (swipeArmed) return;
    swipePointerHeldRef.current = false;
    swipePanTrackingRef.current = false;

    if (swipeRevealedRef.current) {
      closeSwipeReveal();
      return;
    }
    resetSwipeTranslation();
  }, [swipeArmed]);

  useEffect(() => {
    disarmSwipeGestures();
  }, [task.id, task.status]);

  const rowContent = useMemo(
    () => (
      <>
        <View className="flex-row items-start gap-2.5">
          <Animated.View
            style={[statusAnimation.motionStyle, { maxWidth: "45%" }]}
          >
            <View
              className={cn(
                "mt-px justify-center rounded-lg px-2 py-0.5",
                statusClasses.bg,
              )}
            >
              <TaskFieldHighlight
                animation={statusAnimation}
                haloClassName={TASK_STATUS_HALO_CLASSES[status]}
              />
              <Text
                className={cn(
                  "text-xs font-medium leading-[17px]",
                  statusClasses.text,
                )}
              >
                {t(STATUS_LABEL_KEYS[status])}
              </Text>
            </View>
          </Animated.View>
          <View className="min-w-0 flex-1">
            <InlineMarkdown
              content={task.title}
              className={
                isClosed
                  ? "text-muted-foreground text-base font-medium leading-6 line-through"
                  : "text-foreground text-base font-medium leading-6"
              }
            />
          </View>
        </View>

        {hasMeta && (
          <View className="mt-1.5 flex-row flex-wrap items-center gap-x-2 gap-y-1">
            {showOverdue && (
              <View className="flex-row items-center gap-0.5 rounded-md bg-due-overdue px-1 py-px">
                <UiIcon
                  as={Hourglass}
                  className="text-due-overdue-foreground"
                  size={14}
                />
                <Text className="text-due-overdue-foreground text-xs font-medium">
                  {t("task.list.overdue")}
                </Text>
              </View>
            )}
            {rowDate && (
              <Animated.View
                style={[
                  dueDateAnimation.motionStyle,
                  {
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    maxWidth: "100%",
                  },
                ]}
              >
                <TaskFieldHighlight animation={dueDateAnimation} />
                <UiIcon as={Calendar} className={rowDateClassName} size={14} />
                <Text
                  className={cn(
                    "shrink text-xs leading-[18px] tabular-nums",
                    rowDateClassName,
                  )}
                >
                  {formatDueDate(rowDate, { locale, schedule: task })}
                </Text>
                {task.alarmEnabled && !isClosed && (
                  <UiIcon
                    as={BellRing}
                    className={rowDateClassName}
                    size={14}
                    accessibilityLabel={t("task.list.alarm")}
                  />
                )}
              </Animated.View>
            )}
            {recurrenceLabel && (
              <View className="max-w-full flex-row items-center gap-1">
                <UiIcon
                  as={RotateCw}
                  className="text-recurrence-foreground"
                  size={14}
                />
                <Text className="shrink text-xs leading-[18px] text-recurrence-foreground">
                  {recurrenceLabel}
                </Text>
              </View>
            )}
            {projectScope && (
              <TaskProjectScopeChip
                projectName={projectScope.projectName}
                sectionTitle={projectScope.sectionTitle}
              />
            )}
            {contexts.map((c) => (
              <View key={c} className="max-w-full flex-row items-center gap-1">
                <UiIcon
                  as={AtSign}
                  className="text-info-foreground opacity-70"
                  size={14}
                />
                <Text className="shrink text-xs leading-[18px] text-info-foreground">
                  {c.replace(/^@/, "")}
                </Text>
              </View>
            ))}
            {labels.map((label) => {
              const hex = resolveChipHex(label.color);
              return (
                <View
                  key={label.name}
                  className="max-w-full flex-row items-center gap-1"
                >
                  <UiIcon
                    as={Tag}
                    className={
                      hex ? "shrink-0" : "shrink-0 text-muted-foreground"
                    }
                    color={hex}
                    size={14}
                  />
                  <Text className="min-w-0 shrink text-xs leading-[18px] text-muted-foreground">
                    {label.name}
                  </Text>
                </View>
              );
            })}
            {priority && (
              <View className="max-w-full flex-row items-center gap-1">
                <UiIcon
                  as={PRIORITY_DISPLAY[priority].Icon}
                  className={PRIORITY_CLASSES[priority].text}
                  size={14}
                />
                <Text
                  className={cn(
                    "text-xs leading-[18px]",
                    PRIORITY_CLASSES[priority].text,
                  )}
                >
                  {t(PRIORITY_DISPLAY[priority].labelKey)}
                </Text>
              </View>
            )}
            {energy && (
              <View className="max-w-full flex-row items-center gap-1">
                <UiIcon
                  as={ENERGY_DISPLAY[energy].Icon}
                  className={ENERGY_CLASSES[energy].text}
                  size={14}
                />
                <Text
                  className={cn(
                    "text-xs leading-[18px]",
                    ENERGY_CLASSES[energy].text,
                  )}
                >
                  {t(ENERGY_DISPLAY[energy].labelKey)}
                </Text>
              </View>
            )}
            {assignee && (
              <View className="max-w-full flex-row items-center gap-1">
                <UiIcon
                  as={
                    "botConfig" in assignee && assignee.botConfig
                      ? LiaoranIcon
                      : UserRound
                  }
                  className="text-muted-foreground"
                  size={14}
                />
                <Text className="shrink text-xs leading-[18px] text-muted-foreground">
                  {assignee.name}
                </Text>
              </View>
            )}
            {agentPill && (
              <View
                className={cn(
                  "flex-row items-center gap-1 rounded px-2.5 py-1",
                  TONE_CLASSES[agentPill.tone].bg,
                )}
              >
                <UiIcon
                  as={RUN_INDICATOR_ICONS[agentPill.icon]}
                  className={TONE_CLASSES[agentPill.tone].text}
                  size={14}
                />
                <Text
                  className={cn(
                    "text-xs leading-[18px]",
                    TONE_CLASSES[agentPill.tone].text,
                  )}
                >
                  {t(agentPill.labelKey)}
                </Text>
              </View>
            )}
          </View>
        )}
      </>
    ),
    [
      status,
      statusAnimation,
      statusClasses,
      t,
      locale,
      task.title,
      isClosed,
      showOverdue,
      showDateRepeatChip,
      rowDate,
      dueDateAnimation,
      rowDateClassName,
      task.alarmEnabled,
      recurrenceLabel,
      hasMeta,
      projectScope,
      priority,
      energy,
      labels,
      contexts,
      assignee,
      agentPill,
    ],
  );

  return (
    <Animated.View
      style={{
        height: rowExiting ? rowExitHeight : undefined,
        overflow: rowExiting ? "hidden" : undefined,
      }}
    >
      <Animated.View
        style={{
          opacity: rowExitContentProgress,
          transform: [{ translateY: rowExitContentTranslateY }],
        }}
      >
        <View
          ref={rowFrameRef}
          collapsable={false}
          className="relative overflow-hidden"
        >
          {swipeActionVisibility.right &&
            renderSwipeActionReveal(
              "right",
              swipeActionRevealWidth,
              renderSwipeRight,
            )}
          {swipeActionVisibility.left &&
            renderSwipeActionReveal(
              "left",
              swipeActionRevealWidth,
              renderSwipeLeft,
            )}
          <PanGestureHandler
            {...TASK_ROW_SWIPE_PAN_GESTURE_PROPS}
            failOffsetY={TASK_ROW_SWIPE_FAIL_OFFSET_Y}
            touchAction="pan-y"
            onGestureEvent={handleSwipeGesture}
            onHandlerStateChange={handleSwipeStateChange}
          >
            <Animated.View
              style={{
                transform: [
                  { translateX: clampedSwipeTranslateX },
                  { scale: armPulseScale },
                ],
              }}
            >
              <Pressable
                onLayout={handleRowLayout}
                onPress={handleRowPress}
                onPressIn={handleRowPressIn}
                onLongPress={onLongPress}
                onPressOut={handleRowPressOut}
                delayLongPress={TASK_ROW_LONG_PRESS_DELAY_MS}
                className={cn(
                  "min-h-[70px] justify-center p-3",
                  pressed || swipeArmed || selected
                    ? "bg-muted"
                    : awaitingReview
                      ? "bg-review"
                      : "bg-card",
                )}
              >
                {rowContent}
              </Pressable>
            </Animated.View>
          </PanGestureHandler>
        </View>
      </Animated.View>
    </Animated.View>
  );
});
