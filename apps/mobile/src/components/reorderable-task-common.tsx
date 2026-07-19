import {
  reorderTaskOrderWrite,
  updateLocalTask,
  type Task,
} from "@liaoran/shared";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { View } from "react-native";
import { Gesture } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import {
  reorderItems,
  useReorderableDrag,
  useReorderableDragEnd,
  useReorderableDragStart,
  type ReorderableListReorderEvent,
} from "react-native-reorderable-list";
import { playImpact } from "../lib/haptics";
import { localFirstClient } from "../lib/local-first";
import { ThemeConsumer } from "../styles/themes/theme-provider";

// Shared pieces for the reorderable task lists (the flat Inbox/Tasks list and
// the Today buckets). Long-press a row to pick it up, drag vertically to
// reorder; a horizontal swipe stays with the row (done/archive).

export const REORDERABLE_LIST_CONTENT_STYLE = {
  paddingBottom: 32,
  flexGrow: 1,
} as const;

// The picked-up row keeps the library's default scale, but the default
// fade-to-0.75 is replaced by a shadow (ReorderableRow adds it) — an
// overridden opacity disables the built-in animation.
export const REORDER_CELL_ANIMATIONS = { opacity: 1 } as const;

// Row long-press that picks a row up for reorder (task rows read it for
// delayLongPress), and the list pan's activateAfterLongPress derived
// from it: the pan may only activate once the finger has been down
// slightly longer than the pickup long-press. Quick scroll flicks then
// never engage the pan at all — without this gate the pan +
// RefreshControl gesture tangle on Android intermittently swallows
// fast flings (the library documents exactly this workaround).
export const REORDER_PICKUP_LONG_PRESS_MS = 450;
export const REORDER_PAN_ACTIVATE_AFTER_MS = REORDER_PICKUP_LONG_PRESS_MS + 50;

// Explicit RN shadow props, not a nativewind shadow-* class: iOS reads
// shadow*, Android reads elevation, and react-native-web maps shadow*
// to box-shadow. Static parts live on the row permanently; visibility
// is driven by animating shadowOpacity/elevation from the drag
// progress on the UI thread. Android only draws an elevation shadow
// for a view with a background, and iOS shapes the shadow from it, so
// the row carries the themed background color on the same view.
const REORDER_SHADOW_BASE_STYLE = {
  shadowColor: "#000",
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 6 },
} as const;
const REORDER_SHADOW_OPACITY = 0.3;
const REORDER_SHADOW_ELEVATION = 12;
const REORDER_SHADOW_IN_MS = 150;
const REORDER_SHADOW_OUT_MS = 200;

// Reorder is a vertical drag; the row's swipe (done/archive) is horizontal.
// Constraining the list pan to the vertical axis (activeOffsetY) and failing it
// on horizontal (failOffsetX) mirrors TaskRow's activeOffsetX/failOffsetY, so a
// horizontal swipe yields to the row and a still long-press can fire
// onLongPress -> drag() without the pan cancelling it. Caveat: a drag that
// drifts >16px horizontally can fail the pan, so reorder drags stay ~vertical.
const REORDER_PAN_OFFSET: [number, number] = [-16, 16];

export function useReorderPanGesture() {
  return useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(REORDER_PAN_OFFSET)
        .failOffsetX(REORDER_PAN_OFFSET),
    [],
  );
}

export function RowSeparator() {
  // Inset hairline at half strength — enough anchor to scan rows by,
  // quiet enough not to grid the list. Opacity lives in `style`:
  // nativewind silently drops /opacity color modifiers on the hex-var
  // theme tokens.
  return <View className="mx-4 h-px bg-border" style={{ opacity: 0.5 }} />;
}

/**
 * Optimistic preview + order_nums write for a reorderable task list. The
 * preview leads the store during the window between drop and the live query
 * reflecting the write, then clears once `tasks` catches up. `onReorder` writes
 * via the shared `reorderTaskOrderWrite` (same as web).
 */
export function useTaskReorder(tasks: Task[], orderScope: string) {
  const [previewOrder, setPreviewOrder] = useState<Task[] | null>(null);
  const pendingRef = useRef<{ taskId: string; orderNum: number } | null>(null);
  const effective = previewOrder ?? tasks;

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    const task = tasks.find((item) => item.id === pending.taskId);
    if (!task || task.orderNums?.[orderScope] === pending.orderNum) {
      pendingRef.current = null;
      setPreviewOrder(null);
    }
  }, [tasks, orderScope]);

  const onReorder = useCallback(
    ({ from, to }: ReorderableListReorderEvent) => {
      const moved = effective[from];
      if (!moved) return;
      const next = reorderItems(effective, from, to);
      const write = reorderTaskOrderWrite(next, moved.id, orderScope);
      if (!write) return;
      setPreviewOrder(next);
      pendingRef.current = { taskId: write.taskId, orderNum: write.orderNum };
      void updateLocalTask(localFirstClient, write.taskId, write.patch);
    },
    [effective, orderScope],
  );

  return { effective, onReorder };
}

// A picked-up row jiggles (iOS drag-to-reorder feel) — a small rotation
// oscillation while it's the active drag item. Transforms don't affect layout,
// so the list's cell measurements are unaffected.
const REORDER_JIGGLE_DEGREES = 1.6;
const REORDER_JIGGLE_MS = 90;
const REORDER_JIGGLE_SETTLE_MS = 120;

// Calls useReorderableDrag() (which needs the reorderable list's context) and
// hands the drag trigger to the row via a render prop — wire it to the row's
// long-press. Adds a pickup haptic (the phone buzz) and the active-row jiggle.
// Generic over the row content so both the task lists and the projects list
// share the pickup feel.
export function ReorderableRow({
  children,
}: {
  children: (drag: () => void) => ReactElement;
}) {
  return (
    <ThemeConsumer>
      {(context) => (
        <ReorderableRowInner backgroundColor={context?.theme.colors.background}>
          {children}
        </ReorderableRowInner>
      )}
    </ThemeConsumer>
  );
}

function ReorderableRowInner({
  backgroundColor,
  children,
}: {
  backgroundColor?: string;
  children: (drag: () => void) => ReactElement;
}) {
  const drag = useReorderableDrag();
  const rotate = useSharedValue(0);
  // Drag lift 0→1, driven by the library's worklet events — the same
  // UI-thread path its built-in cell animations use, so it fires even
  // where the React isActive re-render proved unreliable on iOS.
  const lift = useSharedValue(0);

  useReorderableDragStart(() => {
    "worklet";
    lift.value = withTiming(1, { duration: REORDER_SHADOW_IN_MS });
    rotate.value = withRepeat(
      withSequence(
        withTiming(REORDER_JIGGLE_DEGREES, { duration: REORDER_JIGGLE_MS }),
        withTiming(-REORDER_JIGGLE_DEGREES, { duration: REORDER_JIGGLE_MS }),
      ),
      -1,
    );
  });
  useReorderableDragEnd(() => {
    "worklet";
    lift.value = withTiming(0, { duration: REORDER_SHADOW_OUT_MS });
    cancelAnimation(rotate);
    rotate.value = withTiming(0, { duration: REORDER_JIGGLE_SETTLE_MS });
  });

  const jiggleStyle = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${rotate.value}deg` }],
    shadowOpacity: REORDER_SHADOW_OPACITY * lift.value,
    elevation: REORDER_SHADOW_ELEVATION * lift.value,
  }));

  const startDrag = useCallback(() => {
    playImpact(); // buzz the phone as the row is picked up
    drag();
  }, [drag]);

  return (
    <Animated.View
      style={[REORDER_SHADOW_BASE_STYLE, { backgroundColor }, jiggleStyle]}
    >
      {children(startDrag)}
    </Animated.View>
  );
}
