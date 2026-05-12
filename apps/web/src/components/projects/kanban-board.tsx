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
import { arrayMove, move } from "@dnd-kit/helpers";
import { Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCreateSection, useUpdateSection } from "@/hooks/use-sections";
import { useUpdateTask } from "@/hooks/use-tasks";
import {
  mergeTaskOverrides,
  useTaskOverridesStore,
} from "@/stores/task-overrides";
import { useSections } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
import { isImeComposing } from "@/lib/keyboard";
import { KanbanColumn, type KanbanColumnData } from "./kanban-column";

const UNSORTED_COLUMN_ID = "col:unsorted";

function columnIdForSection(sectionId: string | null): string {
  return sectionId ? `col:${sectionId}` : UNSORTED_COLUMN_ID;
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
}

export function KanbanBoard({
  projectId,
  tasks,
  includeArchivedSections = false,
}: KanbanBoardProps) {
  const { t } = useI18n();
  const { data: sections = [] } = useSections(projectId, {
    includeArchived: includeArchivedSections,
  });
  const updateTask = useUpdateTask();
  const updateSection = useUpdateSection();
  const createSection = useCreateSection();

  const dragOriginRef = useRef<DragOrigin | null>(null);
  const [addingSection, setAddingSection] = useState(false);
  const [sectionDraft, setSectionDraft] = useState("");
  // Local drag preview state — overrides the live tasks/sections arrays
  // during a drag so unmoved items shift visually as the user drags
  // over different positions. Cleared on dragEnd / cancel. Used to live
  // in the TanStack Query cache before the TanStack DB migration; the
  // live-query cache isn't safe to mutate from the outside, so we keep
  // a per-component override instead.
  const [taskPreview, setTaskPreview] = useState<Task[] | null>(null);
  const [sectionPreview, setSectionPreview] = useState<Section[] | null>(null);

  // Cross-render optimistic patches set by drag-end (and any future
  // kanban-side mutation). Lives in the same store the filter lists
  // use so the override survives unmount/remount during a project
  // re-render. Cleared on mutation settle. See stores/task-overrides.ts.
  const overrides = useTaskOverridesStore((s) => s.overrides);
  const setOverridePatch = useTaskOverridesStore((s) => s.setPatch);
  const clearOverride = useTaskOverridesStore((s) => s.clear);

  // During drag, taskPreview wins (it carries the full per-position
  // reorder). Otherwise we apply overrides on top of the live tasks
  // so the dropped card holds its new section/orderNum without
  // waiting for the live query to catch up.
  const overriddenTasks = useMemo(
    () => mergeTaskOverrides(tasks, overrides),
    [tasks, overrides],
  );
  const effectiveTasks = taskPreview ?? overriddenTasks;
  const effectiveSections = sectionPreview ?? sections;

  const columns = useMemo<KanbanColumnData[]>(() => {
    // effectiveSections is in the user's intended visual order during
    // drag (sectionPreview), otherwise the live-query-sorted order.
    const sortedSections = effectiveSections;
    const tasksBySection = new Map<string | null, Task[]>();
    for (const task of effectiveTasks) {
      const key = task.sectionId ?? null;
      if (!tasksBySection.has(key)) tasksBySection.set(key, []);
      tasksBySection.get(key)!.push(task);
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
  }, [effectiveSections, effectiveTasks, t]);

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
    // flatten back. Don't touch orderNum — dragEnd computes a single
    // getPositionBetween value for the moved task.
    if (sd?.type !== "task" || !sd.task) return;
    const sourceTaskId = sd.task.id;
    const base = taskPreview ?? tasks;

    const groups: Record<string, Task[]> = {};
    for (const col of columns) groups[col.id] = [];
    for (const task of base) {
      const colId = columnIdForSection(task.sectionId ?? null);
      if (!groups[colId]) groups[colId] = [];
      groups[colId].push(task);
    }
    const after = move(groups, event) as Record<string, Task[]>;

    const flat: Task[] = [];
    for (const col of columns) {
      const sectionId = col.section?.id ?? null;
      const arr = after[col.id] ?? [];
      for (const task of arr) {
        flat.push(
          task.id === sourceTaskId ? { ...task, sectionId } : task,
        );
      }
    }
    const visible = new Set(flat.map((t) => t.id));
    for (const task of base) {
      if (!visible.has(task.id)) flat.push(task);
    }
    setTaskPreview(flat);
  }

  function handleDragEnd(event: DragEndEvent) {
    const origin = dragOriginRef.current;
    dragOriginRef.current = null;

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
      const newIndex = colTasks.findIndex((t) => t.id === origin.taskId);
      const sameSection = newSectionId === origin.sectionId;
      const sameIndex = newIndex === origin.index;
      if (newIndex === -1 || (sameSection && sameIndex)) {
        setTaskPreview(null);
        return;
      }
      const before = colTasks[newIndex - 1]?.orderNum ?? null;
      const after = colTasks[newIndex + 1]?.orderNum ?? null;
      const newOrderNum = getPositionBetween(before, after);
      // Hand off from the drag-time preview to the per-task override
      // store: the override keeps the card in its new section/position
      // across the live-query catch-up window. Cleared on mutation
      // settle so the canonical state takes over.
      setOverridePatch(origin.taskId, {
        sectionId: newSectionId,
        orderNum: newOrderNum,
      });
      setTaskPreview(null);
      const settle = () => clearOverride(origin.taskId);
      updateTask.mutate(
        {
          taskId: origin.taskId,
          sectionId: newSectionId,
          orderNum: newOrderNum,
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
      setSectionPreview(null);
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

  return (
    <div className="flex h-full flex-col">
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
