import {
  getPositionBetween,
  type Section,
  type Task,
} from "@liaoran/shared";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/react";
import { Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TaskDetailSheet } from "@/components/task-detail-sheet";
import { useCreateSection, useUpdateSection } from "@/hooks/use-sections";
import { useUpdateTask, useTasks } from "@/hooks/use-tasks";
import { useSections } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { KanbanColumn, type KanbanColumnData } from "./kanban-column";
import {
  defaultProjectFilters,
  matchesProjectFilters,
  ProjectFiltersBar,
  type ProjectFilters,
} from "./project-filters-bar";

const UNSORTED_COLUMN_ID = "col:unsorted";

function columnIdForSection(sectionId: string | null): string {
  return sectionId ? `col:${sectionId}` : UNSORTED_COLUMN_ID;
}

type DragOrigin =
  | { type: "task"; taskId: string; sectionId: string | null; orderNum: number | null }
  | { type: "section"; sectionId: string; index: number };

export function KanbanBoard({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSections(projectId);
  const { data: tasks = [] } = useTasks({ projectId });
  const updateTask = useUpdateTask();
  const updateSection = useUpdateSection();
  const createSection = useCreateSection();

  const dragOriginRef = useRef<DragOrigin | null>(null);
  const [addingSection, setAddingSection] = useState(false);
  const [sectionDraft, setSectionDraft] = useState("");
  const [filters, setFilters] = useState<ProjectFilters>(defaultProjectFilters);

  const tasksKey = ["tasks", { status: undefined, projectId, areaId: undefined }];
  // The hook uses queryKey: ["tasks", filter ?? {}] — the actual key for
  // useTasks({projectId}) is ["tasks", { projectId }]. Match it exactly.
  const taskQueryKey = ["tasks", { projectId }];
  const sectionQueryKey = ["sections", { projectId }];

  const columns = useMemo<KanbanColumnData[]>(() => {
    const sortedSections = [...sections].sort(
      (a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0),
    );
    const tasksBySection = new Map<string | null, Task[]>();
    for (const task of tasks) {
      if (
        !matchesProjectFilters(
          {
            title: task.title,
            status: task.status,
            assigneeId: task.assigneeId ?? null,
          },
          filters,
        )
      ) {
        continue;
      }
      const key = task.sectionId ?? null;
      if (!tasksBySection.has(key)) tasksBySection.set(key, []);
      tasksBySection.get(key)!.push(task);
    }
    for (const arr of tasksBySection.values()) {
      arr.sort((a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0));
    }
    return [
      {
        id: UNSORTED_COLUMN_ID,
        title: t("kanban.unsorted"),
        section: null,
        tasks: tasksBySection.get(null) ?? [],
      },
      ...sortedSections.map<KanbanColumnData>((section) => ({
        id: columnIdForSection(section.id),
        title: section.title,
        section,
        tasks: tasksBySection.get(section.id) ?? [],
      })),
    ];
  }, [sections, tasks, t, filters]);

  function handleDragStart(event: DragStartEvent) {
    const data = event.operation.source?.data as
      | { type: string; task?: Task; section?: Section | null; index?: number }
      | undefined;
    if (data?.type === "task" && data.task) {
      dragOriginRef.current = {
        type: "task",
        taskId: data.task.id,
        sectionId: data.task.sectionId ?? null,
        orderNum: data.task.orderNum ?? null,
      };
    } else if (data?.type === "section" && data.section) {
      dragOriginRef.current = {
        type: "section",
        sectionId: data.section.id,
        index: data.index ?? -1,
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

    // SortableDraggable carries the projected (group, index) — that's
    // dnd-kit's pointer-resolved position, recomputed by the sortable
    // plugin on every move. Read them directly: target.data alone doesn't
    // tell us where to insert when the drop zone is the column body.
    const projected = source as unknown as {
      index?: number;
      group?: string;
    };
    const projectedIndex = projected.index;
    const projectedGroup = projected.group;
    if (
      typeof projectedIndex !== "number" ||
      typeof projectedGroup !== "string"
    ) {
      return;
    }

    // Section reorder — projectedGroup is the SECTION_GROUP, projectedIndex
    // is the new column index. Re-stripe orderNum so columns useMemo
    // (sorted by orderNum) reflects the order.
    if (sd?.type === "section" && sd.section) {
      queryClient.setQueryData<Section[]>(sectionQueryKey, (old) => {
        if (!old) return old;
        const sortedOld = [...old].sort(
          (a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0),
        );
        const sourceIdx = sortedOld.findIndex(
          (s) => s.id === sd.section!.id,
        );
        if (sourceIdx === -1) return old;
        const moved = [...sortedOld];
        const [taken] = moved.splice(sourceIdx, 1);
        const targetIdx = Math.max(
          0,
          Math.min(projectedIndex, moved.length),
        );
        moved.splice(targetIdx, 0, taken);
        return moved.map((s, i) => ({ ...s, orderNum: (i + 1) * 65536 }));
      });
      return;
    }

    // Task move — projectedGroup is the destination column id, projectedIndex
    // is the resolved insertion index inside that column.
    if (sd?.type !== "task" || !sd.task) return;
    const sourceTaskId = sd.task.id;
    const destColumn = columns.find((c) => c.id === projectedGroup);
    if (!destColumn) return;
    const destSectionId = destColumn.section?.id ?? null;

    queryClient.setQueryData<Task[]>(taskQueryKey, (old) => {
      if (!old) return old;
      const sourceTask = old.find((t) => t.id === sourceTaskId);
      if (!sourceTask) return old;

      const groups = new Map<string, Task[]>();
      for (const col of columns) groups.set(col.id, []);
      for (const task of old) {
        if (task.id === sourceTaskId) continue;
        const colId = columnIdForSection(task.sectionId ?? null);
        const arr = groups.get(colId);
        if (arr) arr.push(task);
      }
      for (const arr of groups.values()) {
        arr.sort((a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0));
      }

      const destTasks = groups.get(projectedGroup) ?? [];
      const dropIndex = Math.max(
        0,
        Math.min(projectedIndex, destTasks.length),
      );
      destTasks.splice(dropIndex, 0, sourceTask);

      const flat: Task[] = [];
      for (const col of columns) {
        const sectionId = col.section?.id ?? null;
        const arr = groups.get(col.id) ?? [];
        arr.forEach((task, idx) => {
          flat.push({
            ...task,
            sectionId: task.id === sourceTaskId ? destSectionId : sectionId,
            orderNum: (idx + 1) * 65536,
          });
        });
      }
      const visible = new Set(flat.map((t) => t.id));
      for (const task of old) {
        if (!visible.has(task.id)) flat.push(task);
      }
      return flat;
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;

    if (event.canceled || !origin) {
      // Roll back any optimistic state by refetching.
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      queryClient.invalidateQueries({ queryKey: ["sections", { projectId }] });
      return;
    }

    if (origin.type === "task") {
      const cached = queryClient.getQueryData<Task[]>(taskQueryKey);
      const next = cached?.find((x) => x.id === origin.taskId);
      if (!next) return;
      const sameSection = (next.sectionId ?? null) === origin.sectionId;
      const sameOrder = (next.orderNum ?? null) === origin.orderNum;
      if (sameSection && sameOrder) return;
      updateTask.mutate({
        taskId: origin.taskId,
        sectionId: next.sectionId ?? null,
        orderNum: next.orderNum ?? undefined,
      });
      return;
    }

    if (origin.type === "section") {
      const cached = queryClient.getQueryData<Section[]>(sectionQueryKey);
      if (!cached) return;
      const sortedNow = [...cached].sort(
        (a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0),
      );
      const idx = sortedNow.findIndex((s) => s.id === origin.sectionId);
      if (idx === -1 || idx === origin.index) return;
      const before = sortedNow[idx - 1]?.orderNum ?? null;
      const after = sortedNow[idx + 1]?.orderNum ?? null;
      const newOrder = getPositionBetween(before, after);
      // Persist the resolved order so it matches what the server returns.
      queryClient.setQueryData<Section[]>(sectionQueryKey, (old) =>
        old
          ?.map((s) => (s.id === origin.sectionId ? { ...s, orderNum: newOrder } : s))
          .sort((a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0)),
      );
      updateSection.mutate({
        sectionId: origin.sectionId,
        projectId,
        orderNum: newOrder,
      });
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

  // Suppress an unused `tasksKey` lint while keeping the comment for future
  // readers about the actual react-query key shape.
  void tasksKey;

  return (
    <div className="flex h-full flex-col">
      <ProjectFiltersBar
        projectId={projectId}
        filters={filters}
        onChange={setFilters}
      />
      <DragDropProvider
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
          {columns.map((column, idx) => (
            <KanbanColumn
              key={column.id}
              column={column}
              index={idx}
              projectId={projectId}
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
      <TaskDetailSheet />
    </div>
  );
}
