import { type Task } from "@liaoran/shared";
import { useCallback, type ReactElement, type Ref } from "react";
import {
  RefreshControl,
  type FlatList,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import ReorderableList, {
  type ReorderableListRenderItemInfo,
} from "react-native-reorderable-list";
import {
  RowSeparator,
  ReorderableRow,
  REORDER_CELL_ANIMATIONS,
  REORDER_PAN_ACTIVATE_AFTER_MS,
  REORDERABLE_LIST_CONTENT_STYLE,
  useReorderPanGesture,
  useTaskReorder,
} from "./reorderable-task-common";

// Virtualized drag-to-reorder list (react-native-reorderable-list). Long-press
// a row to pick it up, drag, release to commit — no handle. Used as the native
// manual-order Inbox/Tasks list; the FlatList path stays for web and sorted
// lists. Today's buckets use NestedReorderableList with the same shared pieces.

// Scroll plumbing from useHiddenSearchRowList — the ReorderableList ref is a
// FlatList, so the search-row hide hook drives it directly (no cast).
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
  /** Renders the row; `drag` is wired to the row's long-press to start a drag. */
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
    ({ item }: ReorderableListRenderItemInfo<Task>) => (
      <ReorderableRow>{(drag) => renderRow(item, drag)}</ReorderableRow>
    ),
    [renderRow],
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
      ItemSeparatorComponent={RowSeparator}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
      }
      contentOffset={hiddenSearchRow.contentOffset}
      contentContainerStyle={[
        REORDERABLE_LIST_CONTENT_STYLE,
        hiddenSearchRow.contentContainerStyle,
      ]}
      onContentSizeChange={hiddenSearchRow.onContentSizeChange}
      onLayout={hiddenSearchRow.onLayout}
    />
  );
}
