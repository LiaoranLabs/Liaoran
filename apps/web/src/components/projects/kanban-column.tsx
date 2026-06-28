import type { Section, Task } from "@liaoran/shared";
import { parseTaskInput } from "@liaoran/shared/task-input/parse-task-input";
import { CollisionPriority } from "@dnd-kit/abstract";
import { useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { Archive, ArchiveRestore, GripVertical, Pencil, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AutoLiaoranBadge } from "@/components/auto-liaoran-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAutoLiaoran } from "@/hooks/use-auto-liaoran";
import { useCreateTask } from "@/hooks/use-tasks";
import {
  useArchiveSection,
  useUnarchiveSection,
  useUpdateSection,
} from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { syncTaskLabels } from "@/lib/task-labels";
import { cn } from "@/lib/utils";
import { KanbanCard } from "./kanban-card";
import { SECTION_GROUP, SORTABLE_PLUGINS } from "./dnd";

// Single source of truth for the column show/hide transition duration —
// both the CSS transition here and the board's unmount timer derive from
// it, so they can't drift out of sync.
export const KANBAN_COLUMN_TRANSITION_MS = 360;

export interface KanbanColumnData {
  id: string;
  title: string;
  /** null for the unsorted virtual column */
  section: Section | null;
  tasks: Task[];
  /** Dynamic order scope used by cards in this column. */
  taskOrderScope: string;
  /** Order for a newly-created card appended at the bottom of this column. */
  createTaskOrderNum: number;
  isExiting?: boolean;
}

export function KanbanColumn({
  column,
  index,
  projectId,
  taskDragDisabled,
}: {
  column: KanbanColumnData;
  index: number;
  projectId: string;
  taskDragDisabled?: boolean;
}) {
  const { t } = useI18n();
  const handleRef = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [autoLiaoran, setAutoLiaoran] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState(column.title);
  const [renameError, setRenameError] = useState<string | null>(null);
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
    disabled: !column.section || renaming,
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

  const createTask = useCreateTask();
  const autoLiaoranQueue = useAutoLiaoran();
  const archiveSection = useArchiveSection();
  const unarchiveSection = useUnarchiveSection();
  const isArchived = !!column.section?.archivedAt;
  const updateSection = useUpdateSection();
  const parsedDraft = useMemo(() => parseTaskInput(draft), [draft]);
  const canCreateTask = parsedDraft.title.trim().length > 0;

  async function maybeQueueAutoLiaoran(taskId: string) {
    if (!autoLiaoran) return;
    try {
      await autoLiaoranQueue.mutateAsync(taskId);
    } catch {
      // Non-blocking: the hook already shows localized failure copy.
    }
  }

  async function commitNewTask() {
    const parsed = parseTaskInput(draft);
    const title = parsed.title.trim();
    if (!title) {
      setAdding(false);
      setAutoLiaoran(false);
      return;
    }
    const shouldAutoLiaoran = autoLiaoran;
    // flushSync forces React to render the input-close BEFORE
    // createTask.mutate fires. Without it, React 19's concurrent
    // renderer can batch the setState calls behind the local-db change
    // emission, which keeps the input mounted until the sync write
    // lands. useCreateTask's optimistic insert adds the task on this
    // same tick — by the time mutate runs the input is already gone
    // and the new card takes its place.
    flushSync(() => {
      setDraft("");
      setAutoLiaoran(false);
      setAdding(false);
    });
    try {
      const task = await createTask.mutateAsync({
        title,
        status: "next",
        projectId,
        sectionId: column.section?.id ?? null,
        ...(parsed.priority && { priority: parsed.priority }),
        ...(parsed.dueDate && { dueDate: parsed.dueDate }),
        ...(parsed.contextNames.length > 0 && {
          contexts: parsed.contextNames,
        }),
        ...(parsed.recurrence && {
          recurrence: {
            rule: parsed.recurrence,
            strategy: "fluid" as const,
          },
        }),
        orderNums: {
          [column.taskOrderScope]: column.createTaskOrderNum,
        },
      });
      if (task?.id) {
        await Promise.all([
          parsed.labelNames.length > 0
            ? syncTaskLabels(task.id, parsed.labelNames, "label")
            : Promise.resolve(),
          parsed.contextNames.length > 0
            ? syncTaskLabels(task.id, parsed.contextNames, "context")
            : Promise.resolve(),
        ]);
      }
      if (shouldAutoLiaoran && task?.id) {
        await maybeQueueAutoLiaoran(task.id);
      }
    } catch {
      // Non-blocking: useCreateTask already shows localized failure copy.
    }
  }

  function beginRename() {
    setTitleDraft(column.title);
    setRenameError(null);
    setRenaming(true);
  }

  async function commitRename() {
    if (!column.section) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) return;
    if (trimmed === column.title) {
      setRenaming(false);
      setRenameError(null);
      return;
    }
    try {
      await updateSection.mutateAsync({
        sectionId: column.section.id,
        projectId,
        title: trimmed,
      });
      setRenaming(false);
      setRenameError(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : t("kanban.renameSectionFailed"));
    }
  }

  function cancelRename() {
    setTitleDraft(column.title);
    setRenameError(null);
    setRenaming(false);
  }

  function handleArchiveSection() {
    if (!column.section) return;
    if (!window.confirm(t("kanban.archiveSectionConfirm").replace("{title}", column.title))) return;
    archiveSection.mutate({ sectionId: column.section.id, projectId });
  }

  function handleUnarchiveSection() {
    if (!column.section) return;
    unarchiveSection.mutate({ sectionId: column.section.id, projectId });
  }

  return (
    <div
      ref={setSortableRef}
      data-section-id={column.section?.id ?? "unsorted"}
      style={{ transitionDuration: `${KANBAN_COLUMN_TRANSITION_MS}ms` }}
      className={cn(
        "flex shrink-0 origin-left flex-col overflow-hidden rounded-md border border-border bg-muted/20 transition-[width,opacity,scale] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        column.isExiting
          ? "pointer-events-none w-0 scale-x-[0.02] opacity-70 motion-reduce:w-72 motion-reduce:scale-x-100"
          : "w-72 scale-x-100 opacity-100",
        isDragging && !column.isExiting && "opacity-60",
      )}
    >
      <div className="group border-b border-border px-3 py-2">
        {renaming ? (
          <form
            className="flex flex-col gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              commitRename();
            }}
          >
            <Input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  cancelRename();
                }
              }}
              placeholder={t("kanban.newSectionPlaceholder")}
              className="h-8 text-sm"
            />
            <div className="flex items-center justify-between gap-2">
              {renameError ? (
                <p className="min-w-0 flex-1 truncate text-xs text-destructive">{renameError}</p>
              ) : (
                <span className="flex-1" />
              )}
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={cancelRename}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!titleDraft.trim() || updateSection.isPending}
                >
                  {updateSection.isPending ? t("common.saving") : t("common.save")}
                </Button>
              </div>
            </div>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2">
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
              <span
                className={`truncate text-sm font-medium ${
                  isArchived ? "text-muted-foreground line-through" : ""
                }`}
              >
                {column.title}
              </span>
              {isArchived && (
                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                  {t("kanban.archivedBadge")}
                </span>
              )}
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                {column.tasks.length}
              </span>
            </div>
            {column.section && (
              <div className="flex shrink-0 gap-2 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                {!isArchived && (
                  <button
                    type="button"
                    onClick={beginRename}
                    className="hover:text-foreground"
                    title={t("kanban.renameSection")}
                  >
                    <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                  </button>
                )}
                {isArchived ? (
                  <button
                    type="button"
                    onClick={handleUnarchiveSection}
                    disabled={unarchiveSection.isPending}
                    className="hover:text-foreground disabled:opacity-50"
                    title={t("kanban.unarchiveSection")}
                  >
                    <ArchiveRestore className="h-3.5 w-3.5 text-muted-foreground" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleArchiveSection}
                    disabled={archiveSection.isPending}
                    className="hover:text-foreground disabled:opacity-50"
                    title={t("kanban.archiveSection")}
                  >
                    <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div
        ref={setDroppableRef}
        className={`flex flex-1 flex-col gap-2 overflow-y-auto p-2 transition-colors ${
          isDropTarget ? "bg-primary/5 ring-1 ring-inset ring-primary/30" : ""
        }`}
      >
        {column.tasks.map((task, i) => (
          <KanbanCard
            key={task.id}
            task={task}
            index={i}
            columnId={column.id}
            dragDisabled={taskDragDisabled}
          />
        ))}
        {column.tasks.length === 0 && !adding && (
          <p className="px-2 py-3 text-center text-xs text-muted-foreground">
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
                if (isImeComposing(e)) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitNewTask();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setDraft("");
                  setAutoLiaoran(false);
                  setAdding(false);
                }
              }}
              placeholder={t("kanban.newTaskPlaceholder")}
              className="h-8 text-sm"
            />
            <div className="flex gap-2">
              <AutoLiaoranBadge
                pressed={autoLiaoran}
                onPressedChange={setAutoLiaoran}
                disabled={
                  !canCreateTask ||
                  createTask.isPending ||
                  autoLiaoranQueue.isPending
                }
              />
              <Button
                size="sm"
                onClick={() => void commitNewTask()}
                disabled={
                  !canCreateTask ||
                  createTask.isPending ||
                  autoLiaoranQueue.isPending
                }
              >
                {t("kanban.addTask")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraft("");
                  setAutoLiaoran(false);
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
