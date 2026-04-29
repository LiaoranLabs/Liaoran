import type { Section, Task } from "@liaoran/shared";
import { CollisionPriority } from "@dnd-kit/abstract";
import { useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCaptureTask, useUpdateTask } from "@/hooks/use-tasks";
import { useDeleteSection } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { KanbanCard } from "./kanban-card";
import { SECTION_GROUP, SORTABLE_PLUGINS } from "./dnd";

export interface KanbanColumnData {
  id: string;
  title: string;
  /** null for the unsorted virtual column */
  section: Section | null;
  tasks: Task[];
}

export function KanbanColumn({
  column,
  index,
  projectId,
}: {
  column: KanbanColumnData;
  index: number;
  projectId: string;
}) {
  const { t } = useI18n();
  const handleRef = useRef<HTMLDivElement>(null);
  // Only real sections are sortable. The "Unsorted" virtual column stays put.
  // Use a distinct sortable id so it doesn't collide with the column's
  // droppable id (which is column.id, used by card drops).
  const { ref: setSortableRef, isDragging } = useSortable({
    id: `section-sortable:${column.id}`,
    index,
    type: "section",
    accept: "section",
    group: SECTION_GROUP,
    handle: handleRef,
    data: { type: "section", section: column.section, index },
    disabled: !column.section,
    plugins: SORTABLE_PLUGINS,
  });
  // CollisionPriority.Low so card-on-card drops resolve before the column's
  // body — without this, dropping past a card's centerline always fell
  // through to the column drop and lost the precise insertion index.
  const { ref: setDroppableRef, isDropTarget } = useDroppable({
    id: column.id,
    type: "column",
    accept: "task",
    collisionPriority: CollisionPriority.Low,
    data: { type: "column", column },
  });

  const capture = useCaptureTask();
  const updateTask = useUpdateTask();
  const deleteSection = useDeleteSection();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  async function commitNewTask() {
    const trimmed = draft.trim();
    if (!trimmed) {
      setAdding(false);
      return;
    }
    const task = await capture.mutateAsync(trimmed);
    await updateTask.mutateAsync({
      taskId: task.id,
      projectId,
      sectionId: column.section?.id ?? null,
      status: "next",
    });
    setDraft("");
    setAdding(false);
  }

  function handleDeleteSection() {
    if (!column.section) return;
    if (!window.confirm(t("kanban.deleteSectionConfirm").replace("{title}", column.title))) return;
    deleteSection.mutate({ sectionId: column.section.id, projectId });
  }

  return (
    <div
      ref={setSortableRef}
      className={`flex w-72 shrink-0 flex-col rounded-md border border-border bg-muted/20 ${
        isDragging ? "opacity-60" : ""
      }`}
    >
      <div className="group flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div
          ref={column.section ? handleRef : null}
          className={`flex min-w-0 flex-1 items-center gap-2 ${
            column.section ? "cursor-grab" : ""
          }`}
          title={column.section ? t("kanban.dragSection") : undefined}
        >
          {column.section && (
            <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate text-sm font-medium">{column.title}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {column.tasks.length}
          </span>
        </div>
        {column.section && (
          <button
            type="button"
            onClick={handleDeleteSection}
            disabled={deleteSection.isPending}
            className="shrink-0 opacity-0 transition group-hover:opacity-100 hover:text-destructive disabled:opacity-50"
            title={t("kanban.deleteSection")}
          >
            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        )}
      </div>

      <div
        ref={setDroppableRef}
        className={`flex flex-1 flex-col gap-2 overflow-y-auto p-2 transition-colors ${
          isDropTarget ? "bg-primary/5 ring-1 ring-inset ring-primary/30" : ""
        }`}
      >
        {column.tasks.map((task, i) => (
          <KanbanCard key={task.id} task={task} index={i} columnId={column.id} />
        ))}
        {column.tasks.length === 0 && !adding && (
          <p className="px-2 py-3 text-center text-[11px] text-muted-foreground">
            {t("kanban.columnEmpty")}
          </p>
        )}
      </div>

      <div className="border-t border-border p-2">
        {adding ? (
          <div className="flex flex-col gap-2">
            <Input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitNewTask();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setDraft("");
                  setAdding(false);
                }
              }}
              placeholder={t("kanban.newTaskPlaceholder")}
              className="h-8 text-sm"
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={commitNewTask}
                disabled={!draft.trim() || capture.isPending}
              >
                {t("kanban.addTask")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraft("");
                  setAdding(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent/40"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("kanban.addTask")}
          </button>
        )}
      </div>
    </div>
  );
}
