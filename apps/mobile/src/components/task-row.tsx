import type {
  Task,
  TaskPriority,
  TaskStatus,
} from "@liaoran/shared";
import {
  AGENT_TASK_STATUS_LABEL_KEYS,
  formatDueDate,
  getDueDateTier,
  isAwaitingReviewTask,
  resolveChipHex,
} from "@liaoran/shared";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import { useProjects } from "@liaoran/shared/hooks/use-projects";
import { useSections } from "@liaoran/shared/hooks/use-sections";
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
  Hourglass,
  Inbox,
  Loader2,
  MessageSquare,
  Minus,
  ShieldAlert,
  RotateCw,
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
  StyleSheet,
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
import { playImpact } from "../lib/haptics";
import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../locales";
import { cn } from "../lib/utils";
import {
  ENERGY_CLASSES,
  PRIORITY_CLASSES,
  TASK_STATUS_CLASSES,
  TONE_CLASSES,
} from "../styles/themes/classes";
import { InlineMarkdown } from "./inline-markdown";
import { REORDER_PICKUP_LONG_PRESS_MS } from "./reorderable-task-common";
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
  /**
   * Long-press handler. Reorderable lists pass the drag trigger here so a
   * long-press picks the row up. Swipe actions activate on a horizontal swipe
   * and never need a long-press.
   */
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
// Finger travel (> pane width) needed to fully open a swipe pane — reduces the
// swipe gain so it feels deliberate.
const SWIPE_OPEN_TRAVEL = 1.7 * ACTION_PANE_WIDTH;
// Single source of truth for the swipe transfer function: the eased fraction of
// the pane that is open for a given fraction `t` of SWIPE_OPEN_TRAVEL travelled.
// Slow → fast (t⁴, via RN's Easing.poly). Everything else derives from this —
// the row's interpolation table, the settle-open target (SWIPE_OPEN_TRAVEL, where
// swipeGain reaches 1), and the (web) reveal width — so they can't desync.
const swipeGain = Easing.poly(4);
const SWIPE_EASE_SAMPLES = [0, 0.25, 0.5, 0.75, 0.875, 1];
// Mirror a positive-side sample array to a full symmetric range.
const mirrorSwipeRange = (side: number[]) => [
  ...side.slice(1).reverse().map((v) => -v),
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
const TASK_ROW_DIMMED_OPACITY = 0.34;
const TASK_ROW_SWIPE_FAIL_OFFSET_Y: [number, number] = [-16, 16];
const TASK_ROW_SWIPE_ACTIVE_OFFSET_X: [number, number] = [-28, 28];
type SwipeActionSide = "left" | "right";
type SwipeActionRevealMode = "clipped" | "native";
const TASK_ROW_SWIPE_ACTION_REVEAL_MODE: SwipeActionRevealMode =
  Platform.OS === "web" ? "clipped" : "native";
// Swipe activates on horizontal movement on every platform, leaving a
// long-press free to start a reorder drag on lists that pass `onLongPress`.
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

function useTaskRowSwipeArmedTaskId() {
  return useSyncExternalStore(
    subscribeTaskRowSwipeArmedTask,
    getTaskRowSwipeArmedTaskId,
    getTaskRowSwipeArmedTaskId,
  );
}

// The single open swipe pane, published for a top-level overlay that dismisses
// on any tap outside the exposed confirm strip (empty space, headers, other
// rows — a row can't catch taps outside its own bounds). Published IMMEDIATELY
// (rect null) so the full-bleed dismiss layer is up the instant a pane opens,
// independent of measureInWindow; the confirm strip's window rect fills in once
// measured. `rect` is the exposed strip; everything else dismisses.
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

/**
 * Top-level overlay for an open swipe pane. Mount ONCE near the app root (over
 * the navigator, in window space) so its coordinates line up with the row's
 * `measureInWindow`. While a pane is open it renders a full-screen catcher that
 * dismisses on touch-down, and — layered above it — a confirm hit-target on the
 * exposed strip. So a tap on the strip confirms; a tap/touch on anything else
 * dismisses. Renders nothing when no pane is open.
 */
// Active-run pill: one row per status the pill can show, so tone /
// icon / label can never skew apart. Runs needing the USER (reply or
// approval) read info; queued reads neutral; in-flight reads warning.
const AGENT_PILL: Record<
  "pending" | "running" | "discussion" | "awaiting_approval",
  { tone: keyof typeof TONE_CLASSES; Icon: LucideIcon; labelKey: TranslationKey }
> = {
  pending: {
    tone: "neutral",
    Icon: Hourglass,
    labelKey: AGENT_TASK_STATUS_LABEL_KEYS.pending,
  },
  running: { tone: "warning", Icon: Loader2, labelKey: "mobile.task.agentRunning" },
  discussion: {
    tone: "info",
    Icon: MessageSquare,
    labelKey: "mobile.task.agentWaiting",
  },
  awaiting_approval: {
    tone: "info",
    Icon: ShieldAlert,
    labelKey: "mobile.task.agentApproval",
  },
};

function agentPillFor(status: string) {
  return (AGENT_PILL as Record<string, (typeof AGENT_PILL)["running"]>)[
    status
  ] ?? AGENT_PILL.running;
}

export function TaskSwipeRevealOverlay() {
  const reveal = useActiveSwipeReveal();
  if (!reveal) return null;
  const { rect, confirm, dismiss } = reveal;
  return (
    <View style={StyleSheet.absoluteFill}>
      {/* Dismiss on touch-DOWN so even the start of a scroll/drag on empty
          space (or a re-swipe on the open row) closes the pane immediately. The
          confirm strip sits above this and swallows its own touches. */}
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
  // Feed the raw travel that eases to a full pane width — matching the row's
  // open animation target (SWIPE_OPEN_TRAVEL). Passing ACTION_PANE_WIDTH here
  // would run swipeGain over it again and settle the reveal at ~1/8 width.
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
  onLongPress,
}: TaskRowProps) {
  const swipeTranslateX = useRef(new Animated.Value(0)).current;
  // Brief scale "pop" played when a horizontal swipe arms the row. A scale
  // (not a sideways shake) keeps the feedback off the swipe axis so it
  // never reads as an accidental swipe.
  const armPulseScale = useRef(new Animated.Value(1)).current;
  const rowExitContentProgress = useRef(new Animated.Value(1)).current;
  const rowExitProgress = useRef(new Animated.Value(1)).current;
  // True while a swipe action pane is held open (revealed, then committing) so
  // the arm/disarm logic — which runs inside gesture callbacks — doesn't
  // collapse it before the user taps to confirm or dismiss.
  const swipeRevealedRef = useRef(false);
  // Guards the confirm commit against a double-tap on the revealed pane.
  const swipeCommitStartedRef = useRef(false);
  const rowExitInFlightRef = useRef(false);
  const swipePointerHeldRef = useRef(false);
  const swipePanTrackingRef = useRef(false);
  const swipeArmedRef = useRef(false);
  const swipeRevealSideRef = useRef<SwipeActionSide | null>(null);
  const swipeRevealWidthRef = useRef(0);
  // The row's clip frame — measured in window space when a pane opens so the
  // top-level overlay can place its confirm hit-target on the exposed strip.
  const rowFrameRef = useRef<View>(null);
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
        ? agents?.find((a) => a.id === task.assigneeId)
        : undefined,
    [task.assigneeId, agents],
  );
  const activeAgentTask = activeAgentTaskIds?.get(task.id) ?? null;
  const recurrence = status === "someday" ? null : task.recurrence;
  const recurrenceLabel = recurrence
    ? t(RECURRENCE_LABEL_KEYS[recurrence.rule])
    : null;
  const rowDate = task.dueDate ?? null;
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
    !!activeAgentTask;
  // Row translation follows the eased swipe transfer (see swipeGain). Memoized
  // so the AnimatedInterpolation node isn't rebuilt on every render of the row.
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
      // Fire on the not-armed -> armed transition. The row arms when the swipe
      // pan reaches ACTIVE (a horizontal drag) — long-press is reserved for
      // reorder and never arms the swipe.
      if (!wasArmed) playArmFeedback();
      setTaskRowSwipeArmedTaskId(task.id);
      return;
    }
    clearTaskRowSwipeArmedTaskId(task.id);
  }

  function disarmSwipeGestures() {
    swipePointerHeldRef.current = false;
    swipePanTrackingRef.current = false;
    // A revealed pane keeps the row armed (it holds the single "active row"
    // slot, dimming the others) so tapping/swiping elsewhere dismisses it — see
    // the swipeArmed effect. Don't tear that down here.
    if (swipeRevealedRef.current) return;
    setSwipeArmedState(false);
    setConfirmingSwipeSide(null);
    resetSwipeTranslation();
  }

  function setSwipeActionRevealState(translationX: number) {
    const nextSide =
      translationX > 0 ? "right" : translationX < 0 ? "left" : null;
    // Match the eased row translation (swipeGain), not the raw finger distance,
    // so the revealed width and the sliding row body stay in sync.
    const nextWidth =
      nextSide === null
        ? 0
        : Math.round(
            ACTION_PANE_WIDTH *
              swipeGain(Math.min(1, Math.abs(translationX) / SWIPE_OPEN_TRAVEL)),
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
    // Tap the revealed row → dismiss the open pane (one tap; see closeSwipeReveal).
    if (confirmingSwipeSide !== null) {
      closeSwipeReveal();
      return;
    }
    if (isDimmedByArmedTask) {
      setTaskRowSwipeArmedTaskId(null);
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
    // The scale pop is the visible fallback when the haptic can't fire.
    playImpact();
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
    // The side the finger crossed the threshold toward, if any. A revealed pane
    // is covered by the dismiss overlay, so this only ever runs for a fresh
    // swipe — a touch on an open row hits the overlay and dismisses instead.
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

  function getSwipeHandler(side: SwipeActionSide) {
    return side === "right" ? swipeRightHandler : swipeLeftHandler;
  }

  // Clear the reveal/commit bookkeeping (shared by every path that leaves the
  // revealed state: re-swipe, confirm, dismiss). Callers add their own tail
  // (translation reset, disarm) as needed.
  function clearSwipeRevealFlags() {
    swipeCommitStartedRef.current = false;
    swipeRevealedRef.current = false;
    setConfirmingSwipeSide(null);
    clearActiveSwipeReveal(task.id);
  }

  // A swipe past the threshold no longer fires the action — it settles the
  // pane open and waits for a confirm tap. `swipeRevealedRef` stays true for
  // the whole revealed→committed window so the disarm/arm logic leaves the open
  // pane alone until the user taps the exposed strip (confirm) or the row body /
  // another row (dismiss).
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
      // Target the raw travel that eases to a full pane width, not the pane
      // width itself — otherwise the row settles back to ~1/8 open.
      toValue: side === "right" ? SWIPE_OPEN_TRAVEL : -SWIPE_OPEN_TRAVEL,
      duration: SWIPE_SETTLE_MS,
      useNativeDriver: true,
    }).start();
    // Show the dismiss overlay immediately (rect null → full-screen catcher up
    // the instant the pane opens), then fill in the confirm strip's window rect
    // once measured. A right swipe exposes the pane on the LEFT edge (and vice
    // versa); the frame doesn't translate, so the rect is stable.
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

  // Tapping the revealed pane confirms — runs the exit animation (if any) then
  // the action, the way the swipe used to auto-commit.
  function commitSwipeAction(side: SwipeActionSide) {
    const handler = getSwipeHandler(side);
    if (!handler || swipeCommitStartedRef.current) return;
    swipeCommitStartedRef.current = true;
    const previewStatus = getSwipeActionPreviewStatus(side);
    const shouldExit = getSwipeActionShouldExit(side);
    const completeSwipeAction = createTaskRowSwipeActionCommitter(() => {
      clearSwipeRevealFlags();
      handler();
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

  // Dismiss the revealed pane without running the action. This is an EXPLICIT
  // dismiss, so tear down fully and immediately: clear the reveal flags, drop
  // the armed slot, and snap the row closed. Do NOT route the disarm through
  // scheduleSwipeDisarm — it's guarded by swipePointerHeldRef/swipePanTrackingRef,
  // which are still set when this runs from a tap (a Pressable fires onPress
  // before onPressOut/the pan resolves), so the guarded disarm no-ops and the
  // row stays armed (dimmed "ActionState") until a second tap clears it.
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
    // Losing the armed slot while a pane is open means another row took the slot
    // (e.g. a tap on a dimmed row) — dismiss this reveal so "tap another row"
    // closes the open pane.
    if (swipeRevealedRef.current) {
      closeSwipeReveal();
      return;
    }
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
            {/* The confirm hit-target for the revealed strip lives in the
                top-level TaskSwipeRevealOverlay (window space), so a tap on any
                other pixel — empty space, headers, other rows — dismisses. */}
            {/* Swipe activates on horizontal movement (activeOffsetX) on
                every platform, so a long-press stays free to start a reorder
                drag on lists that pass `onLongPress`. */}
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
                  onLongPress={onLongPress}
                  onPressOut={handleRowPressOut}
                  delayLongPress={TASK_ROW_LONG_PRESS_DELAY_MS}
                  className={cn(
                    "rounded-md border border-transparent px-4 py-4",
                    // Stay highlighted while a horizontal swipe is armed too:
                    // the swipe pan clears `pressed` when it activates, so
                    // `swipeArmed` carries the highlight through the swipe.
                    // Awaiting-review rows get the green review wash as the
                    // row BACKGROUND — a review-colored border read as just
                    // another row border. The press highlight still wins.
                    pressed || swipeArmed
                      ? "bg-muted"
                      : awaitingReview
                        ? "bg-review"
                        : "bg-background",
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
                    <InlineMarkdown
                      content={task.title}
                      className={
                        isClosed
                          ? "flex-1 text-muted-foreground text-lg leading-6 line-through"
                          : "flex-1 text-foreground text-lg leading-6"
                      }
                      numberOfLines={1}
                    />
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
                      {activeAgentTask &&
                        (() => {
                          const pill = agentPillFor(activeAgentTask.status);
                          const tone = TONE_CLASSES[pill.tone];
                          return (
                            <View
                              className={cn(
                                "flex-row items-center gap-1 rounded-full border px-2.5 py-1",
                                tone.bg,
                                tone.border,
                              )}
                            >
                              <UiIcon
                                as={pill.Icon}
                                className={tone.text}
                                size={13}
                              />
                              <Text className={cn("text-sm", tone.text)}>
                                {t(pill.labelKey)}
                              </Text>
                            </View>
                          );
                        })()}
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
