import { type Task } from "@liaoran/shared";
import { useCallback, type ReactElement, type Ref } from "react";
import {
  RefreshControl,
  type FlatList,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { ReorderableListRenderItemInfo } from "react-native-reorderable-list";
import {
  TaskListRow,
  ReorderableList,
  ReorderableRow,
  REORDER_CELL_ANIMATIONS,
  REORDER_PAN_ACTIVATE_AFTER_MS,
  useReorderPanGesture,
  useTaskReorder,
} from "./reorderable-task-common";
import { TASK_LIST_CONTENT_STYLE } from "./task-list-common";

interface HiddenSearchRow {
  ref: Ref<FlatList<Task>>;
  contentOffset: { x: number; y: number } | undefined;
  contentContainerStyle: StyleProp<ViewStyle>;
  onContentSizeChange: (width: number, height: number) => void;
  onLayout: (event: LayoutChangeEvent) => void;
}

interface DraggableTaskListProps {
  tasks: Task[];
  orderScope: string;

  renderRow: (task: Task, drag: () => void) => ReactElement;
  header: ReactElement;
  empty: ReactElement;
  refreshing: boolean;
  onRefresh: () => void;
  hiddenSearchRow: HiddenSearchRow;
}

export function DraggableTaskList({
  tasks,
  orderScope,
  renderRow,
  header,
  empty,
  refreshing,
  onRefresh,
  hiddenSearchRow,
}: DraggableTaskListProps) {
  const { effective, onReorder } = useTaskReorder(tasks, orderScope);
  const reorderPanGesture = useReorderPanGesture();

  const renderItem = useCallback(
    ({ item, index }: ReorderableListRenderItemInfo<Task>) => (
      <ReorderableRow>
        {(drag) => (
          <TaskListRow
            first={index === 0}
            last={index === effective.length - 1}
          >
            {renderRow(item, drag)}
          </TaskListRow>
        )}
      </ReorderableRow>
    ),
    [effective.length, renderRow],
  );

  return (
    <ReorderableList
      ref={hiddenSearchRow.ref}
      data={effective}
      keyExtractor={(item) => item.id}
      renderItem={renderItem}
      onReorder={onReorder}
      panGesture={reorderPanGesture}
      panActivateAfterLongPress={REORDER_PAN_ACTIVATE_AFTER_MS}
      cellAnimations={REORDER_CELL_ANIMATIONS}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
      contentOffset={hiddenSearchRow.contentOffset}
      contentContainerStyle={[
        TASK_LIST_CONTENT_STYLE,
        hiddenSearchRow.contentContainerStyle,
      ]}
      onContentSizeChange={hiddenSearchRow.onContentSizeChange}
      onLayout={hiddenSearchRow.onLayout}
    />
  );
}
