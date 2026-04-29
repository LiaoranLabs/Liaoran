import { getPositionBetween, type Task } from "@liaoran/shared";
import {
  DragDropProvider,
  type DragEndEvent,
} from "@dnd-kit/react";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TaskDetailSheet } from "@/components/task-detail-sheet";
import { useCreateSection } from "@/hooks/use-sections";
import { useUpdateTask, useTasks } from "@/hooks/use-tasks";
import { useSections } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { KanbanColumn, type KanbanColumnData } from "./kanban-column";

const UNSORTED_COLUMN_ID = "col:unsorted";

function columnIdForSection(sectionId: string | null): string {
  return sectionId ? `col:${sectionId}` : UNSORTED_COLUMN_ID;
}

export function KanbanBoard({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const { data: sections = [] } = useSections(projectId);
  const { data: tasks = [] } = useTasks({ projectId });
  const updateTask = useUpdateTask();
  const createSection = useCreateSection();

  const [addingSection, setAddingSection] = useState(false);
  const [sectionDraft, setSectionDraft] = useState("");

  const columns = useMemo<KanbanColumnData[]>(() => {
    const sortedSections = [...sections].sort(
      (a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0),
    );
    const tasksBySection = new Map<string | null, Task[]>();
    for (const task of tasks) {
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
  }, [sections, tasks, t]);

  function handleDragEnd(event: DragEndEvent) {
    if (event.canceled) return;
    const { source, target } = event.operation;
    if (!source || !target) return;

    const sourceData = source.data as { type: string; task?: Task; columnId?: string } | undefined;
    if (sourceData?.type !== "task" || !sourceData.task) return;

    const draggedTask = sourceData.task;
    const targetData = target.data as
      | { type: string; column?: KanbanColumnData; columnId?: string; task?: Task }
      | undefined;

    let destColumnId: string | null = null;
    if (targetData?.type === "column" && targetData.column) {
      destColumnId = targetData.column.id;
    } else if (targetData?.type === "task" && targetData.task) {
      destColumnId = targetData.columnId ?? columnIdForSection(targetData.task.sectionId ?? null);
    }
    if (!destColumnId) return;

    const destColumn = columns.find((c) => c.id === destColumnId);
    if (!destColumn) return;

    // Resolve the drop index inside the destination column.
    const destTasks = destColumn.tasks.filter((t) => t.id !== draggedTask.id);
    let dropIndex = destTasks.length;
    if (targetData?.type === "task" && targetData.task) {
      const idx = destTasks.findIndex((t) => t.id === targetData.task!.id);
      if (idx !== -1) dropIndex = idx;
    }

    const before = destTasks[dropIndex - 1]?.orderNum ?? null;
    const after = destTasks[dropIndex]?.orderNum ?? null;
    const newOrderNum = getPositionBetween(before, after);
    const newSectionId = destColumn.section?.id ?? null;

    if (
      newSectionId === (draggedTask.sectionId ?? null) &&
      newOrderNum === draggedTask.orderNum
    ) {
      return;
    }

    updateTask.mutate({
      taskId: draggedTask.id,
      sectionId: newSectionId,
      orderNum: newOrderNum,
    });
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
    <>
      <DragDropProvider onDragEnd={handleDragEnd}>
        <div className="flex h-full gap-3 overflow-x-auto p-4">
          {columns.map((column) => (
            <KanbanColumn key={column.id} column={column} projectId={projectId} />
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
    </>
  );
}
