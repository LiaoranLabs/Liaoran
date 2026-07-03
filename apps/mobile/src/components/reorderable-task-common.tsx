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
  useIsActive,
  useReorderableDrag,
  type ReorderableListReorderEvent,
} from "react-native-reorderable-list";
import { playImpact } from "../lib/haptics";
import { localFirstClient } from "../lib/local-first";

// Shared pieces for the reorderable task lists (the flat Inbox/Tasks list and
// the Today buckets). Long-press a row to pick it up, drag vertically to
// reorder; a horizontal swipe stays with the row (done/archive).

export const REORDERABLE_LIST_CONTENT_STYLE = {
  paddingBottom: 32,
  flexGrow: 1,
} as const;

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
  return <View className="h-px bg-border mx-4" />;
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
  const drag = useReorderableDrag();
  const isActive = useIsActive();
  const rotate = useSharedValue(0);

  useEffect(() => {
    if (isActive) {
      rotate.value = withRepeat(
        withSequence(
          withTiming(REORDER_JIGGLE_DEGREES, { duration: REORDER_JIGGLE_MS }),
          withTiming(-REORDER_JIGGLE_DEGREES, { duration: REORDER_JIGGLE_MS }),
        ),
        -1,
      );
    } else {
      cancelAnimation(rotate);
      rotate.value = withTiming(0, { duration: REORDER_JIGGLE_SETTLE_MS });
    }
  }, [isActive, rotate]);

  const jiggleStyle = useAnimatedStyle(() => ({
    transform: [{ rotateZ: `${rotate.value}deg` }],
  }));

  const startDrag = useCallback(() => {
    playImpact(); // buzz the phone as the row is picked up
    drag();
  }, [drag]);

  return <Animated.View style={jiggleStyle}>{children(startDrag)}</Animated.View>;
}
