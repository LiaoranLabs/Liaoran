import {
  getPositionBetween,
  POSITION_GAP,
  type Section,
  type Task,
} from "@liaoran/shared";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/react";
import { arrayMove, move } from "@dnd-kit/helpers";
import { Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DND_PROVIDER_PLUGINS } from "./dnd";
import { useCreateSection, useUpdateSection } from "@/hooks/use-sections";
import { useUpdateTask } from "@/hooks/use-tasks";
import { useSections } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import {
  taskOrderPatch,
  taskOrderValue,
} from "@/lib/task-order";
import { taskOrderScope } from "@/lib/task-order-scopes";
import {
  hasTaskSort,
  sortTasksByKeys,
  type TaskSortKey,
} from "@/lib/task-sort";
import {
  KANBAN_COLUMN_TRANSITION_MS,
  KanbanColumn,
  type KanbanColumnData,
} from "./kanban-column";

const UNSORTED_COLUMN_ID = "col:unsorted";

function columnIdForSection(sectionId: string | null): string {
  return sectionId ? `col:${sectionId}` : UNSORTED_COLUMN_ID;
}

type KanbanTaskOrderFields = Pick<
  Task,
  "id" | "createdAt" | "orderNums"
>;

function timeValue(value: Date | string | null | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

function sortKanbanTasksByBaseline<T extends KanbanTaskOrderFields>(
  tasks: readonly T[],
): T[] {
  return [...tasks].sort(
    (a, b) =>
      timeValue(a.createdAt) - timeValue(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

// Kanban has its own per-column order scope. Give unordered siblings synthetic
// slots in the provided visual/baseline order, so scoped order values can
// persist between them without touching other task-list surfaces.
function scopedOrderKeyById<T extends KanbanTaskOrderFields>(
  tasks: readonly T[],
  scope: string,
  excludeTaskId?: string,
): Map<string, number> {
  const keyById = new Map<string, number>();
  let unorderedIndex = 0;

  for (const task of tasks) {
    if (task.id === excludeTaskId) continue;
    const orderNum = taskOrderValue(task, scope);
    if (orderNum != null) {
      keyById.set(task.id, orderNum);
    } else {
      unorderedIndex += 1;
      keyById.set(task.id, unorderedIndex * POSITION_GAP);
    }
  }

  return keyById;
}

function sortKanbanTasksByScopedOrder<T extends KanbanTaskOrderFields>(
  tasks: readonly T[],
  scope: string,
): T[] {
  const baseline = sortKanbanTasksByBaseline(tasks);
  const baselineIndexById = new Map(
    baseline.map((task, index) => [task.id, index]),
  );
  const keyById = scopedOrderKeyById(baseline, scope);
  return tasks
    .map((task) => ({
      task,
      index: baselineIndexById.get(task.id) ?? Number.POSITIVE_INFINITY,
      key: keyById.get(task.id) ?? Number.POSITIVE_INFINITY,
    }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map((entry) => entry.task);
}

function orderNumAfterLastKanbanTask<T extends KanbanTaskOrderFields>(
  tasks: readonly T[],
  scope: string,
): number {
  const last = tasks[tasks.length - 1];
  if (!last) return getPositionBetween(null, null);
  const keyById = scopedOrderKeyById(tasks, scope);
  return getPositionBetween(keyById.get(last.id) ?? null, null);
}

type DragOrigin =
  | {
      type: "task";
      taskId: string;
      sectionId: string | null;
      index: number;
    }
  | { type: "section"; sectionId: string; index: number };

export interface KanbanBoardProps {
  projectId: string;
  tasks: Task[];
  // Surface archived sections as columns too. Wired up from the
  // project page when the user toggles the Archived status filter,
  // otherwise archived tasks (which keep their sectionId) would be
  // orphaned with no column to land in.
  includeArchivedSections?: boolean;
  sortKeys?: TaskSortKey[];
}

export function KanbanBoard({
  projectId,
  tasks,
  includeArchivedSections = false,
  sortKeys = [],
}: KanbanBoardProps) {
  const { t } = useI18n();
  const { data: sections = [] } = useSections(projectId, {
    includeArchived: includeArchivedSections,
  });
  const updateTask = useUpdateTask();
  const updateSection = useUpdateSection();
  const createSection = useCreateSection();

  const dragOriginRef = useRef<DragOrigin | null>(null);
  const unsortedExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const unsortedExitStartTimerRef = useRef<
    ReturnType<typeof setTimeout> | null
  >(null);
  const previousRawUnsortedColumnVisibleRef = useRef(false);
  const [addingSection, setAddingSection] = useState(false);
  const [sectionDraft, setSectionDraft] = useState("");
  // Drag-time preview — drives the visual reorder while the user is
  // dragging. On drop, keep it visible until the local-first mutation
  // resolves; clearing immediately re-renders the old order for a frame
  // and makes Kanban feel less direct than task lists.
  const [taskPreview, setTaskPreview] = useState<Task[] | null>(null);
  const [sectionPreview, setSectionPreview] = useState<Section[] | null>(null);
  // The column under the pointer, so its whole body highlights while dragging.
  const [hoveredColumnId, setHoveredColumnId] = useState<string | null>(null);

  const effectiveTasks = taskPreview ?? tasks;
  const effectiveSections = sectionPreview ?? sections;
  const sortActive = hasTaskSort(sortKeys);
  const hasUnsortedTasks = effectiveTasks.some(
    (task) => (task.sectionId ?? null) === null,
  );
  const keepUnsortedColumnDuringDrag =
    dragOriginRef.current?.type === "task" &&
    dragOriginRef.current.sectionId === null;
  const rawShouldShowUnsortedColumn =
    hasUnsortedTasks || keepUnsortedColumnDuringDrag;
  const [retainedUnsortedColumn, setRetainedUnsortedColumn] =
    useState(false);
  const [exitingUnsortedColumn, setExitingUnsortedColumn] = useState(false);

  const clearUnsortedExitTimer = useCallback(() => {
    if (unsortedExitStartTimerRef.current != null) {
      clearTimeout(unsortedExitStartTimerRef.current);
      unsortedExitStartTimerRef.current = null;
    }
    if (unsortedExitTimerRef.current == null) return;
    clearTimeout(unsortedExitTimerRef.current);
    unsortedExitTimerRef.current = null;
  }, []);

  const startUnsortedExit = useCallback(() => {
    clearUnsortedExitTimer();
    setRetainedUnsortedColumn(true);
    setExitingUnsortedColumn(false);
    unsortedExitStartTimerRef.current = setTimeout(() => {
      unsortedExitStartTimerRef.current = null;
      setExitingUnsortedColumn(true);
      unsortedExitTimerRef.current = setTimeout(() => {
        unsortedExitTimerRef.current = null;
        setExitingUnsortedColumn(false);
        setRetainedUnsortedColumn(false);
      }, KANBAN_COLUMN_TRANSITION_MS);
    }, 0);
  }, [clearUnsortedExitTimer]);

  useEffect(() => clearUnsortedExitTimer, [clearUnsortedExitTimer]);

  useEffect(() => {
    const wasVisible = previousRawUnsortedColumnVisibleRef.current;
    previousRawUnsortedColumnVisibleRef.current =
      rawShouldShowUnsortedColumn;

    if (rawShouldShowUnsortedColumn) {
      clearUnsortedExitTimer();
      setRetainedUnsortedColumn(true);
      setExitingUnsortedColumn(false);
      return;
    }

    if (wasVisible) startUnsortedExit();
  }, [
    clearUnsortedExitTimer,
    rawShouldShowUnsortedColumn,
    startUnsortedExit,
  ]);

  const columns = useMemo<KanbanColumnData[]>(() => {
    // effectiveSections is in the user's intended visual order during
    // drag (sectionPreview), otherwise the live-query-sorted order.
    const sortedSections = effectiveSections;
    const sortSettledTasks = taskPreview === null;
    const tasksBySection = new Map<string | null, Task[]>();
    for (const task of effectiveTasks) {
      const key = task.sectionId ?? null;
      if (!tasksBySection.has(key)) tasksBySection.set(key, []);
      tasksBySection.get(key)!.push(task);
    }
    const unsortedTasks = tasksBySection.get(null) ?? [];
    const shouldShowUnsortedColumn =
      rawShouldShowUnsortedColumn || retainedUnsortedColumn;
    const unsortedOrderScope = taskOrderScope.projectKanban(projectId, null);
    const orderedUnsortedTasks = sortSettledTasks
      ? sortKanbanTasksByScopedOrder(unsortedTasks, unsortedOrderScope)
      : unsortedTasks;
    const visibleUnsortedTasks = sortActive
      ? sortTasksByKeys(orderedUnsortedTasks, sortKeys)
      : orderedUnsortedTasks;
    const unsortedColumn: KanbanColumnData[] = shouldShowUnsortedColumn
      ? [
          {
            id: UNSORTED_COLUMN_ID,
            title: t("kanban.unsorted"),
            section: null,
            tasks: visibleUnsortedTasks,
            isExiting:
              exitingUnsortedColumn && !rawShouldShowUnsortedColumn,
            taskOrderScope: unsortedOrderScope,
            createTaskOrderNum:
              orderNumAfterLastKanbanTask(
                orderedUnsortedTasks,
                unsortedOrderScope,
              ),
          },
        ]
      : [];
    return [
      ...unsortedColumn,
      ...sortedSections.map<KanbanColumnData>((section) => {
        const sectionTasks = tasksBySection.get(section.id) ?? [];
        const sectionOrderScope = taskOrderScope.projectKanban(
          projectId,
          section.id,
        );
        const orderedTasks = sortSettledTasks
          ? sortKanbanTasksByScopedOrder(sectionTasks, sectionOrderScope)
          : sectionTasks;
        const visibleTasks = sortActive
          ? sortTasksByKeys(orderedTasks, sortKeys)
          : orderedTasks;
        return {
          id: columnIdForSection(section.id),
          title: section.title,
          section,
          tasks: visibleTasks,
          taskOrderScope: sectionOrderScope,
          createTaskOrderNum:
            orderNumAfterLastKanbanTask(orderedTasks, sectionOrderScope),
        };
      }),
    ];
  }, [
    effectiveSections,
    effectiveTasks,
    projectId,
    t,
    taskPreview,
    sortActive,
    sortKeys,
    exitingUnsortedColumn,
    retainedUnsortedColumn,
    rawShouldShowUnsortedColumn,
  ]);

  function sectionIndex(section: Section | null): number {
    if (!section) return -1;
    return effectiveSections.findIndex((item) => item.id === section.id);
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.operation.source?.data as
      | { type: string; task?: Task; section?: Section | null; index?: number }
      | undefined;
    if (data?.type === "task" && data.task) {
      const sectionId = data.task.sectionId ?? null;
      const colId = columnIdForSection(sectionId);
      const col = columns.find((c) => c.id === colId);
      const idx = col?.tasks.findIndex((t) => t.id === data.task!.id) ?? -1;
      dragOriginRef.current = {
        type: "task",
        taskId: data.task.id,
        sectionId,
        index: idx,
      };
    } else if (data?.type === "section" && data.section) {
      dragOriginRef.current = {
        type: "section",
        sectionId: data.section.id,
        index: sectionIndex(data.section),
      };
    } else {
      dragOriginRef.current = null;
    }
  }

  function handleDragOver(event: DragOverEvent) {
    const { source, target } = event.operation;
    if (!source || !target) return;
    const sd = source.data as
      | { type: string; task?: Task; section?: Section | null }
      | undefined;
    const td = target.data as
      | { type: string; section?: Section | null }
      | undefined;

    // Section reorder — arrayMove on the preview array. dragEnd reads
    // the resulting order to compute a single getPositionBetween value
    // for the moved section.
    if (sd?.type === "section" && sd.section) {
      if (td?.type !== "section" || !td.section) return;
      if (sd.section.id === td.section.id) return;
      const base = sectionPreview ?? sections;
      const sourceIdx = base.findIndex((s) => s.id === sd.section!.id);
      const targetIdx = base.findIndex((s) => s.id === td.section!.id);
      if (sourceIdx === -1 || targetIdx === -1) return;
      setSectionPreview(arrayMove(base, sourceIdx, targetIdx));
      return;
    }

    // Task move — build per-column groups, run move() from @dnd-kit/helpers,
    // flatten back. Don't touch any stored order value here — dragEnd writes
    // only this column's dynamic order scope for the moved task.
    if (sd?.type !== "task" || !sd.task) return;
    const sourceTaskId = sd.task.id;
    const base = taskPreview ?? tasks;

    const groups: Record<string, Task[]> = {};
    const groupedIds = new Set<string>();
    for (const col of columns) {
      groups[col.id] = [...col.tasks];
      for (const task of col.tasks) groupedIds.add(task.id);
    }
    for (const task of base) {
      if (groupedIds.has(task.id)) continue;
      const colId = columnIdForSection(task.sectionId ?? null);
      if (!groups[colId]) groups[colId] = [];
      groups[colId].push(task);
    }
    const after = move(groups, event) as Record<string, Task[]>;

    const flat: Task[] = [];
    let hoveredCol: string | null = null;
    for (const col of columns) {
      const sectionId = col.section?.id ?? null;
      const arr = after[col.id] ?? [];
      for (const task of arr) {
        const isSource = task.id === sourceTaskId;
        if (isSource) hoveredCol = col.id; // the column the drag landed in
        flat.push(isSource ? { ...task, sectionId } : task);
      }
    }
    setHoveredColumnId(hoveredCol);
    const visible = new Set(flat.map((t) => t.id));
    for (const task of base) {
      if (!visible.has(task.id)) flat.push(task);
    }
    setTaskPreview(flat);
  }

  function handleDragEnd(event: DragEndEvent) {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;
    setHoveredColumnId(null);

    if (event.canceled || !origin) {
      // Discard the preview; live data takes over again.
      setTaskPreview(null);
      setSectionPreview(null);
      return;
    }

    if (origin.type === "task") {
      const preview = taskPreview ?? tasks;
      const next = preview.find((x) => x.id === origin.taskId);
      if (!next) {
        setTaskPreview(null);
        return;
      }
      const newSectionId = next.sectionId ?? null;
      const newColId = columnIdForSection(newSectionId);
      const colTasks = preview.filter(
        (t) => columnIdForSection(t.sectionId ?? null) === newColId,
      );
      const orderScope = taskOrderScope.projectKanban(projectId, newSectionId);
      const newIndex = colTasks.findIndex((t) => t.id === origin.taskId);
      const sameSection = newSectionId === origin.sectionId;
      const sameIndex = newIndex === origin.index;
      if (newIndex === -1 || (sameSection && sameIndex)) {
        setTaskPreview(null);
        return;
      }
      const keyById = scopedOrderKeyById(
        colTasks,
        orderScope,
        origin.taskId,
      );
      const beforeTask = colTasks[newIndex - 1];
      const afterTask = colTasks[newIndex + 1];
      const before = beforeTask ? keyById.get(beforeTask.id) ?? null : null;
      const after = afterTask ? keyById.get(afterTask.id) ?? null : null;
      const newOrderNum = getPositionBetween(before, after);
      // Hold the preview until the mutation settles so the card doesn't
      // flash back to its old order for a frame.
      const settle = () => setTaskPreview(null);
      updateTask.mutate(
        {
          taskId: origin.taskId,
          sectionId: newSectionId,
          ...taskOrderPatch(next, orderScope, newOrderNum),
        },
        { onSuccess: settle, onError: settle },
      );
      return;
    }

    if (origin.type === "section") {
      const preview = sectionPreview ?? sections;
      const idx = preview.findIndex((s) => s.id === origin.sectionId);
      if (idx === -1 || idx === origin.index) {
        setSectionPreview(null);
        return;
      }
      const before = preview[idx - 1]?.orderNum ?? null;
      const after = preview[idx + 1]?.orderNum ?? null;
      const newOrder = getPositionBetween(before, after);
      const settle = () => setSectionPreview(null);
      updateSection.mutate(
        {
          sectionId: origin.sectionId,
          projectId,
          orderNum: newOrder,
        },
        { onSuccess: settle, onError: settle },
      );
    }
  }

  async function commitNewSection() {
    const trimmed = sectionDraft.trim();
    if (!trimmed) {
      setAddingSection(false);
      return;
    }
    const lastOrder =
      sections.reduce((max, s) => Math.max(max, s.orderNum ?? 0), 0) + 65536;
    await createSection.mutateAsync({
      projectId,
      title: trimmed,
      orderNum: lastOrder,
    });
    setSectionDraft("");
    setAddingSection(false);
  }

  return (
    <div className="flex h-full flex-col">
      <DragDropProvider
        plugins={DND_PROVIDER_PLUGINS}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
          {columns.map((column) => (
            <KanbanColumn
              key={column.id}
              column={column}
              index={sectionIndex(column.section)}
              projectId={projectId}
              taskDragDisabled={sortActive}
              highlighted={hoveredColumnId === column.id}
            />
          ))}
          <div className="flex w-72 shrink-0 flex-col gap-2">
            {addingSection ? (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-2">
                <Input
                  autoFocus
                  value={sectionDraft}
                  onChange={(e) => setSectionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitNewSection();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setSectionDraft("");
                      setAddingSection(false);
                    }
                  }}
                  placeholder={t("kanban.newSectionPlaceholder")}
                  className="h-8 text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={commitNewSection}
                    disabled={!sectionDraft.trim() || createSection.isPending}
                  >
                    {t("kanban.addSection")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setSectionDraft("");
                      setAddingSection(false);
                    }}
                  >
                    {t("common.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingSection(true)}
                className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-border bg-transparent px-3 py-3 text-sm text-muted-foreground hover:bg-accent/30"
              >
                <Plus className="h-4 w-4" />
                {t("kanban.addSection")}
              </button>
            )}
          </div>
        </div>
      </DragDropProvider>
    </div>
  );
}
