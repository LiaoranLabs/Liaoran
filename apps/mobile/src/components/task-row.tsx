import type {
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
import { filterLabelsByKind } from "@liaoran/shared/util/label-kind";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";
import * as Haptics from "expo-haptics";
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
  Inbox,
  Loader2,
  Minus,
  RotateCw,
  Sparkles,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react-native";
import {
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
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import {
  PanGestureHandler,
  State,
  type PanGestureHandlerEventPayload,
  type PanGestureHandlerStateChangeEvent,
} from "react-native-gesture-handler";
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
import {
  createTaskRowSwipeActionCommitter,
  TASK_ROW_SWIPE_ACTION_FALLBACK_MS,
} from "./task-row-swipe-action";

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
  animateCompleteExit?: boolean;
  animateUncompleteExit?: boolean;
  animateArchiveExit?: boolean;
  animateDeleteExit?: boolean;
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

const RECURRENCE_LABEL_KEYS: Record<
  NonNullable<Task["recurrence"]>["rule"],
  TranslationKey
> = {
  daily: "task.detail.recurrence.daily",
  weekly: "task.detail.recurrence.weekly",
  monthly: "task.detail.recurrence.monthly",
  yearly: "task.detail.recurrence.yearly",
};

const ACTION_PANE_WIDTH = 96;
const SWIPE_ACTION_THRESHOLD = 56;
const SWIPE_SETTLE_MS = 90;
const TASK_ROW_EXIT_CONTENT_MS = 140;
const TASK_ROW_EXIT_COLLAPSE_MS = 260;
const TASK_ROW_SWIPE_ARM_DELAY_MS = 450;
const TASK_ROW_DIMMED_OPACITY = 0.34;
const TASK_ROW_SWIPE_FAIL_OFFSET_Y: [number, number] = [-16, 16];
const TASK_ROW_WEB_SWIPE_ACTIVE_OFFSET_X: [number, number] = [-16, 16];
type SwipeActionSide = "left" | "right";
type SwipeActionRevealMode = "clipped" | "native";
const TASK_ROW_SWIPE_ACTION_REVEAL_MODE: SwipeActionRevealMode =
  Platform.OS === "web" ? "clipped" : "native";
const TASK_ROW_SWIPE_PAN_GESTURE_PROPS =
  Platform.OS === "web"
    ? { activeOffsetX: TASK_ROW_WEB_SWIPE_ACTIVE_OFFSET_X }
    : { activateAfterLongPress: TASK_ROW_SWIPE_ARM_DELAY_MS };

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

function useTaskRowSwipeArmedTaskId() {
  return useSyncExternalStore(
    subscribeTaskRowSwipeArmedTask,
    getTaskRowSwipeArmedTaskId,
    getTaskRowSwipeArmedTaskId,
  );
}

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
        side === "left"
          ? "left-0 items-start pl-6"
          : "right-0 items-end pr-6",
        toneClassName,
      )}
      style={{ width: ACTION_PANE_WIDTH }}
    >
      <UiIcon
        as={Icon}
        className="text-complete-action-foreground"
        size={22}
      />
    </View>
  );
}

function CompleteAction() {
  return (
    <ActionPane
      side="left"
      toneClassName="bg-complete-action"
      Icon={Check}
    />
  );
}

function UncompleteAction() {
  return (
    <ActionPane
      side="left"
      toneClassName="bg-info-solid"
      Icon={Inbox}
    />
  );
}

function ArchiveAction() {
  return (
    <ActionPane
      side="right"
      toneClassName="bg-warning-solid"
      Icon={Archive}
    />
  );
}

function DeleteAction() {
  return (
    <ActionPane
      side="right"
      toneClassName="bg-destructive"
      Icon={Trash2}
    />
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
      className="max-w-[220px] shrink-0 flex-row items-center overflow-hidden rounded border border-border bg-background px-2 py-1"
      testID="task-row-project-scope-chip"
    >
      <Text
        className="min-w-0 shrink text-sm text-muted-foreground"
        numberOfLines={1}
      >
        {projectName}
      </Text>
      {sectionTitle && (
        <>
          <Text
            className="mx-1 shrink-0 text-sm text-muted-foreground/70"
            testID="task-row-project-scope-separator"
          >
            /
          </Text>
          <Text
            className="min-w-0 shrink text-sm text-muted-foreground"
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
  isDimmedByArmedTask,
  swipeArmed,
  confirmingSwipeSide,
  clippedSwipeActionSide,
  hasRightAction,
  hasLeftAction,
}: {
  isDimmedByArmedTask: boolean;
  swipeArmed: boolean;
  confirmingSwipeSide: SwipeActionSide | null;
  clippedSwipeActionSide: SwipeActionSide | null;
  hasRightAction: boolean;
  hasLeftAction: boolean;
}) {
  if (isDimmedByArmedTask) return { left: false, right: false };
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
    side === "right" ? ACTION_PANE_WIDTH : -ACTION_PANE_WIDTH;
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

export function TaskRow({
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
}: TaskRowProps) {
  const swipeTranslateX = useRef(new Animated.Value(0)).current;
  // Brief scale "pop" played when a long-press arms the row. A scale
  // (not a sideways shake) keeps the feedback off the swipe axis so it
  // never reads as an accidental swipe.
  const armPulseScale = useRef(new Animated.Value(1)).current;
  const rowExitContentProgress = useRef(new Animated.Value(1)).current;
  const rowExitProgress = useRef(new Animated.Value(1)).current;
  const swipeActionInFlightRef = useRef(false);
  const rowExitInFlightRef = useRef(false);
  const swipePointerHeldRef = useRef(false);
  const swipePanTrackingRef = useRef(false);
  const longPressJustArmedRef = useRef(false);
  const swipeArmedRef = useRef(false);
  const swipeRevealSideRef = useRef<SwipeActionSide | null>(null);
  const swipeRevealWidthRef = useRef(0);
  const [swipeVisualStatus, setSwipeVisualStatus] =
    useState<TaskStatus | null>(null);
  const [confirmingSwipeSide, setConfirmingSwipeSide] =
    useState<SwipeActionSide | null>(null);
  const [swipeRevealSide, setSwipeRevealSide] =
    useState<SwipeActionSide | null>(null);
  const [swipeActionRevealWidth, setSwipeActionRevealWidth] = useState(0);
  const [rowMeasuredHeight, setRowMeasuredHeight] = useState(0);
  const [rowExiting, setRowExiting] = useState(false);
  // Immediate touch-down highlight, set/cleared from the Pressable's
  // onPressIn/onPressOut (see handleRowPressIn).
  const [pressed, setPressed] = useState(false);
  const rawStatus = task.status as TaskStatus;
  const status = swipeVisualStatus ?? rawStatus;
  const armedTaskRowId = useTaskRowSwipeArmedTaskId();
  const swipeArmed = armedTaskRowId === task.id;
  const isDimmedByArmedTask =
    armedTaskRowId !== null && armedTaskRowId !== task.id;
  // Two-stage destructive (left swipe): open → archive;
  // archived → delete.
  const swipeLeftHandler = rawStatus === "archived" ? onDelete : onArchive;
  const renderSwipeLeft =
    rawStatus === "archived" ? DeleteAction : ArchiveAction;
  // Two-stage complete (right swipe): non-done → done;
  // done → back to inbox.
  const swipeRightHandler =
    rawStatus === "done" ? onUncomplete : onComplete;
  const renderSwipeRight =
    rawStatus === "done" ? UncompleteAction : CompleteAction;
  const swipeActionVisibility = getSwipeActionVisibility({
    isDimmedByArmedTask,
    swipeArmed,
    confirmingSwipeSide,
    clippedSwipeActionSide: swipeRevealSide,
    hasRightAction: swipeRightHandler != null,
    hasLeftAction: swipeLeftHandler != null,
  });
  // Agent lookups are React-Query cached + WS-invalidated.
  const { data: agents } = useAgents();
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
  // task.labels carries both kinds; contexts render below from
  // task.contexts so filter the labels strip to "label" only.
  const labels = filterLabelsByKind(task.labels, "label");
  const contexts = normalizeTaskContexts(task.contexts);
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
        ? agents?.find((a) => a.id === task.assigneeId)
        : undefined,
    [task.assigneeId, agents],
  );
  const activeAgentTask = activeAgentTaskIds?.get(task.id) ?? null;
  const recurrence = status === "someday" ? null : task.recurrence;
  const recurrenceLabel = recurrence
    ? t(RECURRENCE_LABEL_KEYS[recurrence.rule])
    : null;
  const rowDate =
    task.dueDate ?? (status === "someday" ? (task.reviewAt ?? null) : null);
  const rowDateClassName =
    rowDate == null
      ? "text-recurrence-foreground"
      : dueDateClassName(rowDate, isClosed);
  const showDateRepeatChip = rowDate != null || recurrenceLabel != null;

  const hasMeta =
    priority !== null ||
    energy !== null ||
    labels.length > 0 ||
    contexts.length > 0 ||
    !!projectScope?.projectScopeLabel ||
    !!assignee ||
    !!activeAgentTask ||
    awaitingReview;
  const clampedSwipeTranslateX = swipeTranslateX.interpolate({
    inputRange: [-ACTION_PANE_WIDTH, 0, ACTION_PANE_WIDTH],
    outputRange: [-ACTION_PANE_WIDTH, 0, ACTION_PANE_WIDTH],
    extrapolate: "clamp",
  });
  const handleSwipeGesture = Animated.event<PanGestureHandlerEventPayload>(
    [{ nativeEvent: { translationX: swipeTranslateX } }],
    {
      listener: createSwipeActionRevealGestureListener(
        setSwipeActionRevealState,
      ),
      useNativeDriver: true,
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
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onComplete?.();
    });
  }

  function setSwipeArmedState(next: boolean) {
    const wasArmed = swipeArmedRef.current;
    swipeArmedRef.current = next;
    if (next) {
      // Fire on the not-armed -> armed transition regardless of which
      // path armed the row. The long-press hold usually arms via the
      // pan's activateAfterLongPress timer (ACTIVE), which preempts the
      // inner Pressable's onLongPress — so keying off onLongPress alone
      // would miss the common case.
      if (!wasArmed) playArmFeedback();
      setTaskRowSwipeArmedTaskId(task.id);
      return;
    }
    clearTaskRowSwipeArmedTaskId(task.id);
  }

  function disarmSwipeGestures() {
    swipePointerHeldRef.current = false;
    swipePanTrackingRef.current = false;
    longPressJustArmedRef.current = false;
    setSwipeArmedState(false);
    if (!swipeActionInFlightRef.current) setConfirmingSwipeSide(null);
    resetSwipeTranslation();
  }

  function setSwipeActionRevealState(translationX: number) {
    const nextSide =
      translationX > 0 ? "right" : translationX < 0 ? "left" : null;
    const nextWidth =
      nextSide === null
        ? 0
        : Math.min(ACTION_PANE_WIDTH, Math.round(Math.abs(translationX)));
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
    if (isDimmedByArmedTask) {
      setTaskRowSwipeArmedTaskId(null);
      return;
    }
    if (longPressJustArmedRef.current) {
      longPressJustArmedRef.current = false;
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
    router.push({
      pathname: "/tasks/[id]",
      params: { id: task.id },
    });
  }

  function playArmFeedback() {
    // Haptics can reject on simulators / unsupported hardware — the
    // scale pop is the visible fallback, so swallow the rejection.
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
      () => {},
    );
    armPulseScale.stopAnimation();
    armPulseScale.setValue(1);
    Animated.sequence([
      Animated.timing(armPulseScale, {
        toValue: 1.03,
        duration: 80,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(armPulseScale, {
        toValue: 1,
        duration: 110,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }

  function armSwipeGestures() {
    longPressJustArmedRef.current = true;
    setSwipeArmedState(true);
  }

  function handleRowPressIn() {
    // Immediate touch-down highlight, bracketed reliably by onPressOut.
    // Not driven off the pan handler's BEGAN: it emits a spurious
    // trailing BEGAN *after* release (FAILED -> BEGAN) which would
    // re-stick the highlight once the finger is already up.
    setPressed(true);
    swipePointerHeldRef.current = true;
  }

  function handleRowPressOut() {
    // Clear the touch-down highlight the instant the finger lifts.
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
    if (translationX >= SWIPE_ACTION_THRESHOLD) {
      runSwipeAction(swipeRightHandler, "right");
      return;
    }
    if (translationX <= -SWIPE_ACTION_THRESHOLD) {
      runSwipeAction(swipeLeftHandler, "left");
      return;
    }
    resetSwipeTranslation();
    scheduleSwipeDisarm();
  }

  function getSwipeActionPreviewStatus(
    side: SwipeActionSide,
  ): TaskStatus | null {
    if (side === "right") {
      return rawStatus === "done" ? "inbox" : "done";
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
        useNativeDriver: true,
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

  function runSwipeAction(
    handler: (() => void) | undefined,
    side: SwipeActionSide,
  ) {
    if (!handler) {
      resetSwipeTranslation();
      scheduleSwipeDisarm();
      return;
    }
    if (!swipeArmedRef.current) {
      resetSwipeTranslation();
      return;
    }
    if (swipeActionInFlightRef.current) return;
    const previewStatus = getSwipeActionPreviewStatus(side);
    const shouldExit = getSwipeActionShouldExit(side);
    const completeSwipeAction = createTaskRowSwipeActionCommitter(() => {
      swipeActionInFlightRef.current = false;
      setConfirmingSwipeSide(null);
      handler();
    }, TASK_ROW_SWIPE_ACTION_FALLBACK_MS);
    swipeActionInFlightRef.current = true;
    setConfirmingSwipeSide(side);
    previewConfirmedSwipeActionReveal(side, setSwipeActionRevealState);
    Animated.timing(swipeTranslateX, {
      toValue: side === "right" ? ACTION_PANE_WIDTH : -ACTION_PANE_WIDTH,
      duration: SWIPE_SETTLE_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) {
        resetSwipeTranslation();
        completeSwipeAction.commit();
        return;
      }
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
    });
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
  }, [rowExitContentProgress, rowExitProgress, task.id]);

  useEffect(() => {
    rowExitInFlightRef.current = false;
    setRowExiting(false);
    rowExitContentProgress.setValue(1);
    rowExitProgress.setValue(1);
  }, [rowExitContentProgress, rowExitProgress, task.status]);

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
    longPressJustArmedRef.current = false;
    if (swipeActionInFlightRef.current) return;
    resetSwipeTranslation();
  }, [swipeArmed]);

  useEffect(() => {
    disarmSwipeGestures();
  }, [task.id, task.status]);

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
          style={{ opacity: isDimmedByArmedTask ? TASK_ROW_DIMMED_OPACITY : 1 }}
        >
          <View className="relative overflow-hidden">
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
            {/* Native keeps the long-press arm. RNW accepts a regular
                horizontal swipe because RNGH web fails activateAfterLongPress
                pans once movement exceeds its default touch slop. */}
            <PanGestureHandler
              {...TASK_ROW_SWIPE_PAN_GESTURE_PROPS}
              failOffsetY={TASK_ROW_SWIPE_FAIL_OFFSET_Y}
              // Web only (no-op on native): without this RNGH stamps
              // touch-action:none on the swipe layer, which blocks the
              // browser from vertical-scrolling the list on touch (wheel
              // still works). pan-y hands vertical panning to the browser
              // while horizontal stays available for the swipe.
              touchAction="pan-y"
              onGestureEvent={handleSwipeGesture}
              onHandlerStateChange={handleSwipeStateChange}
            >
              {/* Opaque base so the (translucent) highlight tint never
                  reveals the action panes behind it. This is also the
                  layer that slides on swipe to expose those panes. */}
              <Animated.View
                className="bg-background"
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
                  onLongPress={armSwipeGestures}
                  onPressOut={handleRowPressOut}
                  delayLongPress={TASK_ROW_SWIPE_ARM_DELAY_MS}
                  className={cn(
                    "border-l-4 px-4 py-4",
                    // Stay highlighted while armed too: the long-press
                    // hold cancels the Pressable when it arms (clearing
                    // `pressed`), so `swipeArmed` carries the highlight
                    // through the hold and keeps the armed row marked.
                    pressed || swipeArmed ? "bg-muted" : "bg-background",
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
                    {showDateRepeatChip && (
                      <View className="shrink-0 flex-row items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1">
                        {rowDate && (
                          <>
                            <UiIcon
                              as={Calendar}
                              className={rowDateClassName}
                              size={14}
                            />
                            <Text className={cn("text-sm", rowDateClassName)}>
                              {formatDueDate(rowDate, { locale })}
                            </Text>
                          </>
                        )}
                        {rowDate && recurrenceLabel && (
                          <View className="mx-0.5 h-3.5 w-px bg-border" />
                        )}
                        {recurrenceLabel && (
                          <>
                            <UiIcon
                              as={RotateCw}
                              className="text-recurrence-foreground"
                              size={13}
                            />
                            <Text className="text-recurrence-foreground text-sm">
                              {recurrenceLabel}
                            </Text>
                          </>
                        )}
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
                      {projectScope && (
                        <TaskProjectScopeChip
                          projectName={projectScope.projectName}
                          sectionTitle={projectScope.sectionTitle}
                        />
                      )}
                      {priority && (
                        <View className="flex-row items-center gap-1">
                          <UiIcon
                            as={PRIORITY_DISPLAY[priority].Icon}
                            className={PRIORITY_CLASSES[priority].text}
                            size={14}
                          />
                          <Text
                            className={cn(
                              "text-sm",
                              PRIORITY_CLASSES[priority].text,
                            )}
                          >
                            {t(PRIORITY_DISPLAY[priority].labelKey)}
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
                            {t(ENERGY_DISPLAY[energy].labelKey)}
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
                              hex ? { backgroundColor: `${hex}4d` } : undefined
                            }
                          >
                            <Text
                              className={
                                hex
                                  ? "text-sm text-foreground"
                                  : "text-sm text-muted-foreground"
                              }
                            >
                              {label.name}
                            </Text>
                          </View>
                        );
                      })}
                      {contexts.map((c) => (
                        <View key={c} className="rounded bg-info px-2 py-1">
                          <Text className="text-sm text-foreground">{c}</Text>
                        </View>
                      ))}
                      {assignee && (
                        <View className="flex-row items-center gap-1 rounded-full border border-border bg-background px-2.5 py-1">
                          <UiIcon
                            as={Bot}
                            className="text-muted-foreground"
                            size={13}
                          />
                          <Text className="text-sm text-muted-foreground">
                            @{assignee.name}
                          </Text>
                        </View>
                      )}
                      {activeAgentTask && (
                        <View
                          className={cn(
                            "flex-row items-center gap-1 rounded-full border px-2.5 py-1",
                            TONE_CLASSES.warning.bg,
                            TONE_CLASSES.warning.border,
                          )}
                        >
                          <UiIcon
                            as={Loader2}
                            className={TONE_CLASSES.warning.text}
                            size={13}
                          />
                          <Text
                            className={cn("text-sm", TONE_CLASSES.warning.text)}
                          >
                            {t("mobile.task.agentRunning")}
                          </Text>
                        </View>
                      )}
                    </View>
                  )}
                </Pressable>
              </Animated.View>
            </PanGestureHandler>
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
