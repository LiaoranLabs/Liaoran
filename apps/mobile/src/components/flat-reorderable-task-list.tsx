import {
  reorderTaskOrderWrite,
  updateLocalTask,
  type Task,
} from "@liaoran/shared";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type Ref,
} from "react";
import {
  RefreshControl,
  type FlatList,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import ReorderableList, {
  reorderItems,
  type ReorderableListReorderEvent,
  type ReorderableListRenderItemInfo,
} from "react-native-reorderable-list";
import { startOfDay } from "../lib/agenda";
import { localFirstClient } from "../lib/local-first";
import { coerceTaskDate } from "../lib/task-dates";
import {
  REORDERABLE_LIST_CONTENT_STYLE,
  REORDER_CELL_ANIMATIONS,
  REORDER_PAN_ACTIVATE_AFTER_MS,
  ReorderableRow,
  RowSeparator,
  useReorderPanGesture,
} from "./reorderable-task-common";

// A single flat virtualized reorderable list over sectioned tasks (day headers
// + tasks, or Today's overdue/today buckets). Because it's one list, a drag can
// cross section boundaries; the screen decides what that means via
// `onReorderTask` (reschedule + reorder). Keeps onEndReached (infinite scroll)
// when the screen passes it.

export type FlatReorderItem =
  | { type: "header"; key: string; sectionKey: string; element: ReactElement }
  | { type: "task"; key: string; sectionKey: string; task: Task };

export interface FlatReorderContext {
  movedTask: Task;
  sourceSectionKey: string;
  targetSectionKey: string;
  /** The target section's tasks in post-move order (includes the moved task). */
  targetTasks: Task[];
}

export interface FlatReorderWrite {
  /** The dueDate / orderNums to persist. */
  update: Partial<Pick<Task, "dueDate" | "orderNums">>;
  /** The order scope written — set when `update.orderNums` is (drives settle). */
  scope?: string;
}

// A day/bucket drop: reorder within the target section's manual `scope`, and
// (when the drop crossed sections) re-date the task via `dueDateFor`. Shared by
// Today's buckets and Calendar's day sections. Returns null for a no-op.
export function sectionReorderWrite(
  { movedTask, sourceSectionKey, targetSectionKey, targetTasks }: FlatReorderContext,
  scope: string,
  dueDateFor: () => Date,
): FlatReorderWrite | null {
  const write = reorderTaskOrderWrite(targetTasks, movedTask.id, scope);
  const rescheduled = sourceSectionKey !== targetSectionKey;
  if (!write && !rescheduled) return null;
  return {
    update: {
      ...(rescheduled ? { dueDate: dueDateFor() } : {}),
      ...(write?.patch ?? {}),
    },
    scope,
  };
}

// The write has landed once the live row reflects every field we wrote: the
// due day (for `dueDate`) and the scoped order value (for `orderNums`).
function isWriteSettled(task: Task, write: FlatReorderWrite): boolean {
  if (write.update.dueDate != null) {
    const target = coerceTaskDate(write.update.dueDate);
    const due = coerceTaskDate(task.dueDate);
    if (!target || !due || startOfDay(due).getTime() !== startOfDay(target).getTime()) {
      return false;
    }
  }
  if (write.update.orderNums && write.scope) {
    if (task.orderNums?.[write.scope] !== write.update.orderNums[write.scope]) {
      return false;
    }
  }
  return true;
}

interface FlatReorderableTaskListProps {
  items: FlatReorderItem[];
  liveTasks: Task[] | undefined;
  /** Compute the write for a drop; return null for a no-op (snaps back). */
  onReorderTask: (context: FlatReorderContext) => FlatReorderWrite | null;
  renderRow: (task: Task, drag: () => void) => ReactElement;
  /** Rendered as ListHeaderComponent (the search row). */
  header: ReactElement;
  /** Rendered when there are no items (e.g. Today with nothing due). */
  empty?: ReactElement;
  refreshing: boolean;
  onRefresh: () => void;
  onEndReached?: () => void;
  listRef: Ref<FlatList<FlatReorderItem>>;
  contentOffset: { x: number; y: number } | undefined;
  contentContainerStyle: StyleProp<ViewStyle>;
  onContentSizeChange: (width: number, height: number) => void;
  onListLayout: (event: LayoutChangeEvent) => void;
}

export function FlatReorderableTaskList({
  items,
  liveTasks,
  onReorderTask,
  renderRow,
  header,
  empty,
  refreshing,
  onRefresh,
  onEndReached,
  listRef,
  contentOffset,
  contentContainerStyle,
  onContentSizeChange,
  onListLayout,
}: FlatReorderableTaskListProps) {
  const [preview, setPreview] = useState<FlatReorderItem[] | null>(null);
  const pendingRef = useRef<{ taskId: string; write: FlatReorderWrite } | null>(
    null,
  );
  const effective = preview ?? items;
  const panGesture = useReorderPanGesture();

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || !liveTasks) return;
    const task = liveTasks.find((item) => item.id === pending.taskId);
    if (!task || isWriteSettled(task, pending.write)) {
      pendingRef.current = null;
      setPreview(null);
    }
  }, [liveTasks]);

  const handleReorder = useCallback(
    ({ from, to }: ReorderableListReorderEvent) => {
      const moved = effective[from];
      if (!moved || moved.type !== "task") return;
      const reordered = reorderItems(effective, from, to);
      const newIndex = reordered.findIndex((item) => item.key === moved.key);
      // Target section = nearest header above the drop.
      let headerIndex = -1;
      for (let i = newIndex - 1; i >= 0; i -= 1) {
        if (reordered[i]?.type === "header") {
          headerIndex = i;
          break;
        }
      }
      const header = headerIndex >= 0 ? reordered[headerIndex] : undefined;
      if (!header || header.type !== "header") return;
      const targetTasks: Task[] = [];
      for (let i = headerIndex + 1; i < reordered.length; i += 1) {
        const item = reordered[i];
        if (!item || item.type === "header") break;
        targetTasks.push(item.task);
      }
      const result = onReorderTask({
        movedTask: moved.task,
        sourceSectionKey: moved.sectionKey,
        targetSectionKey: header.sectionKey,
        targetTasks,
      });
      if (!result) return;
      setPreview(reordered);
      pendingRef.current = { taskId: moved.task.id, write: result };
      void updateLocalTask(localFirstClient, moved.task.id, result.update);
    },
    [effective, onReorderTask],
  );

  const renderItem = useCallback(
    ({ item }: ReorderableListRenderItemInfo<FlatReorderItem>) =>
      item.type === "header" ? (
        item.element
      ) : (
        <ReorderableRow>{(drag) => renderRow(item.task, drag)}</ReorderableRow>
      ),
    [renderRow],
  );

  return (
    <ReorderableList
      ref={listRef}
      className="flex-1"
      data={effective}
      keyExtractor={(item) => item.key}
      renderItem={renderItem}
      onReorder={handleReorder}
      panGesture={panGesture}
      panActivateAfterLongPress={REORDER_PAN_ACTIVATE_AFTER_MS}
      cellAnimations={REORDER_CELL_ANIMATIONS}
      ItemSeparatorComponent={RowSeparator}
      contentOffset={contentOffset}
      contentContainerStyle={[REORDERABLE_LIST_CONTENT_STYLE, contentContainerStyle]}
      onContentSizeChange={onContentSizeChange}
      onLayout={onListLayout}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      onEndReached={onEndReached}
      onEndReachedThreshold={onEndReached ? 0.5 : undefined}
    />
  );
}
