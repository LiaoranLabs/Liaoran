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
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCreateSection, useUpdateSection } from "@/hooks/use-sections";
import { useUpdateTask } from "@/hooks/use-tasks";
import { useSections } from "@/hooks/use-sections";
import { useI18n } from "@/lib/i18n";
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
}

export function KanbanBoard({ projectId, tasks }: KanbanBoardProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { data: sections = [] } = useSections(projectId);
  const updateTask = useUpdateTask();
  const updateSection = useUpdateSection();
  const createSection = useCreateSection();
  const [searchParams, setSearchParams] = useSearchParams();

  // Sidebar deep-links a section as ?section=<id>; scroll the matching
  // column into view once it has rendered, then strip the param so a
  // page refresh doesn't re-scroll.
  useEffect(() => {
    const target = searchParams.get("section");
    if (!target) return;
    if (sections.length === 0 && target !== "unsorted") return;
    const el = document.querySelector<HTMLElement>(
      `[data-section-id="${CSS.escape(target)}"]`,
    );
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
    const next = new URLSearchParams(searchParams);
    next.delete("section");
    setSearchParams(next, { replace: true });
  }, [searchParams, sections, setSearchParams]);

  const dragOriginRef = useRef<DragOrigin | null>(null);
  const [addingSection, setAddingSection] = useState(false);
  const [sectionDraft, setSectionDraft] = useState("");
  // Cache key must match the parent's useTasks() call. ProjectDetailPage
  // fetches with { projectId, includeArchived: true } so the toolbar's Status
  // filter can opt archived tasks in client-side. DnD optimistic updates
  // write to this same key.
  const taskQueryKey = ["tasks", { projectId, includeArchived: true }];
  const sectionQueryKey = ["sections", { projectId }];

  const columns = useMemo<KanbanColumnData[]>(() => {
    // Server returns sections ordered by orderNum, then createdAt. Trust
    // that order so dragOver's arrayMove drives the optimistic visual.
    const sortedSections = sections;
    const tasksBySection = new Map<string | null, Task[]>();
    for (const task of tasks) {
      const key = task.sectionId ?? null;
      if (!tasksBySection.has(key)) tasksBySection.set(key, []);
      tasksBySection.get(key)!.push(task);
    }
    // No client-side sort: server returns tasks ordered by orderNum, and
    // dragOver mutates the cache array order to drive the optimistic
    // visual reorder. Sorting again would override that.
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

    // Section reorder — arrayMove on the cache array. Don't re-stripe
    // orderNum here; dragEnd computes a single getPositionBetween value
    // for the moved section so server orderNums stay collision-free.
    if (sd?.type === "section" && sd.section) {
      if (td?.type !== "section" || !td.section) return;
      if (sd.section.id === td.section.id) return;
      queryClient.setQueryData<Section[]>(sectionQueryKey, (old) => {
        if (!old) return old;
        const sourceIdx = old.findIndex((s) => s.id === sd.section!.id);
        const targetIdx = old.findIndex((s) => s.id === td.section!.id);
        if (sourceIdx === -1 || targetIdx === -1) return old;
        return arrayMove(old, sourceIdx, targetIdx);
      });
      return;
    }

    // Task move — build per-column groups (preserving cache array order),
    // run move() from @dnd-kit/helpers, flatten back. Don't touch orderNum
    // — dragEnd computes a single getPositionBetween value for the moved
    // task so unmoved tasks keep their server orderNum and we don't get
    // ties.
    if (sd?.type !== "task" || !sd.task) return;
    const sourceTaskId = sd.task.id;

    queryClient.setQueryData<Task[]>(taskQueryKey, (old) => {
      if (!old) return old;
      const groups: Record<string, Task[]> = {};
      for (const col of columns) groups[col.id] = [];
      for (const task of old) {
        const colId = columnIdForSection(task.sectionId ?? null);
        if (!groups[colId]) groups[colId] = [];
        groups[colId].push(task);
      }
      // No per-column sort: cache array order reflects server orderNum
      // order (server orders by orderNum, then createdAt).
      const after = move(groups, event) as Record<string, Task[]>;

      const flat: Task[] = [];
      for (const col of columns) {
        const sectionId = col.section?.id ?? null;
        const arr = after[col.id] ?? [];
        for (const task of arr) {
          // Only patch sectionId on the moved task; leave orderNum alone.
          flat.push(
            task.id === sourceTaskId ? { ...task, sectionId } : task,
          );
        }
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
      const newSectionId = next.sectionId ?? null;
      const newColId = columnIdForSection(newSectionId);
      // Cache array preserves the dragOver-mutated order; find the source's
      // index in its destination column and compute getPositionBetween
      // against its actual neighbors (server orderNums, untouched).
      const colTasks = (cached ?? []).filter(
        (t) => columnIdForSection(t.sectionId ?? null) === newColId,
      );
      const newIndex = colTasks.findIndex((t) => t.id === origin.taskId);
      if (newIndex === -1) return;
      const sameSection = newSectionId === origin.sectionId;
      const sameIndex = newIndex === origin.index;
      if (sameSection && sameIndex) return;
      const before = colTasks[newIndex - 1]?.orderNum ?? null;
      const after = colTasks[newIndex + 1]?.orderNum ?? null;
      const newOrderNum = getPositionBetween(before, after);
      // Persist the resolved order to the cache so the visible position
      // survives the post-mutation refetch.
      queryClient.setQueryData<Task[]>(taskQueryKey, (old) =>
        old?.map((t) =>
          t.id === origin.taskId
            ? { ...t, sectionId: newSectionId, orderNum: newOrderNum }
            : t,
        ),
      );
      updateTask.mutate({
        taskId: origin.taskId,
        sectionId: newSectionId,
        orderNum: newOrderNum,
      });
      return;
    }

    if (origin.type === "section") {
      const cached = queryClient.getQueryData<Section[]>(sectionQueryKey);
      if (!cached) return;
      // dragOver mutated the cache array; trust the array order.
      const idx = cached.findIndex((s) => s.id === origin.sectionId);
      if (idx === -1 || idx === origin.index) return;
      const before = cached[idx - 1]?.orderNum ?? null;
      const after = cached[idx + 1]?.orderNum ?? null;
      const newOrder = getPositionBetween(before, after);
      queryClient.setQueryData<Section[]>(sectionQueryKey, (old) =>
        old?.map((s) =>
          s.id === origin.sectionId ? { ...s, orderNum: newOrder } : s,
        ),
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
