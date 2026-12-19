import {
  moveTaskToDate,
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
import {
  reorderItems,
  type ReorderableListReorderEvent,
  type ReorderableListRenderItemInfo,
} from "react-native-reorderable-list";
import { startOfDay } from "../lib/agenda";
import { useSpaceLocalFirstClient } from "../lib/local-first";
import { coerceTaskDate } from "../lib/task-dates";
import {
  REORDER_CELL_ANIMATIONS,
  REORDER_PAN_ACTIVATE_AFTER_MS,
  ReorderableRow,
  ReorderableList,
  TaskListRow,
  useReorderPanGesture,
} from "./reorderable-task-common";
import { TASK_LIST_CONTENT_STYLE } from "./task-list-common";

export type FlatReorderItem =
  | { type: "header"; key: string; sectionKey: string; element: ReactElement }
  | { type: "task"; key: string; sectionKey: string; task: Task };

export interface FlatReorderContext {
  movedTask: Task;
  sourceSectionKey: string;
  targetSectionKey: string;

  targetTasks: Task[];
}

export interface FlatReorderWrite {
  update: Partial<Pick<Task, "dueDate" | "time" | "timezone" | "orderNums">>;

  scope?: string;
}

export function sectionReorderWrite(
  {
    movedTask,
    sourceSectionKey,
    targetSectionKey,
    targetTasks,
  }: FlatReorderContext,
  scope: string,
  dueDateFor: () => Date,
): FlatReorderWrite | null {
  const write = reorderTaskOrderWrite(targetTasks, movedTask.id, scope);
  const rescheduled = sourceSectionKey !== targetSectionKey;
  if (!write && !rescheduled) return null;
  return {
    update: {
      ...(rescheduled ? moveTaskToDate(movedTask, dueDateFor()) : {}),
      ...(write?.patch ?? {}),
    },
    scope,
  };
}

function isWriteSettled(task: Task, write: FlatReorderWrite): boolean {
  if (write.update.time !== undefined && task.time !== write.update.time)
    return false;
  if (
    write.update.timezone !== undefined &&
    task.timezone !== write.update.timezone
  )
    return false;
  if (write.update.dueDate != null) {
    const target = coerceTaskDate(write.update.dueDate);
    const due = coerceTaskDate(task.dueDate);
    if (
      !target ||
      !due ||
      startOfDay(due).getTime() !== startOfDay(target).getTime()
    ) {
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

  onReorderTask: (context: FlatReorderContext) => FlatReorderWrite | null;
  renderRow: (task: Task, drag: () => void) => ReactElement;

  header: ReactElement;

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
  const localFirstClient = useSpaceLocalFirstClient();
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
    [effective, onReorderTask, localFirstClient],
  );

  const renderItem = useCallback(
    ({ item, index }: ReorderableListRenderItemInfo<FlatReorderItem>) =>
      item.type === "header" ? (
        item.element
      ) : (
        <ReorderableRow>
          {(drag) => (
            <TaskListRow
              first={effective[index - 1]?.type !== "task"}
              last={effective[index + 1]?.type !== "task"}
            >
              {renderRow(item.task, drag)}
            </TaskListRow>
          )}
        </ReorderableRow>
      ),
    [effective, renderRow],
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
      contentOffset={contentOffset}
      contentContainerStyle={[TASK_LIST_CONTENT_STYLE, contentContainerStyle]}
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
