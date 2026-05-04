import type { Task } from "@liaoran/shared";
import { AtSign, Tag } from "lucide-react";
import { useMemo } from "react";
import { FILTERS } from "@/components/filters";
import type { UseTaskFiltersResult } from "@/hooks/use-task-filters";
import { isKnownFilterKey, type FilterKey } from "@/lib/task-filter-defs";
import { parseContexts } from "@/lib/task-contexts";
import { useI18n } from "@/lib/i18n";
import type { TaskFilterChipRowConfig } from "./task-filter-panel";

export type FilterChipKind = "label" | "context";
export interface FilterChipEditTarget {
  name: string;
  kind: FilterChipKind;
}

export interface TaskFilterChipOption {
  name: string;
  color?: string | null;
  taskCount: number;
}

function isOpenTask(task: Task): boolean {
  return task.status !== "done" && task.status !== "archived";
}

function sortedOptions(
  options: Map<string, { name: string; color?: string | null; taskCount: number }>,
): TaskFilterChipOption[] {
  return Array.from(options.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function deriveTaskFilterChipOptions(tasks: Task[]): {
  labels: TaskFilterChipOption[];
  contextLabels: TaskFilterChipOption[];
} {
  const labels = new Map<string, TaskFilterChipOption>();
  const contexts = new Map<string, TaskFilterChipOption>();

  for (const task of tasks) {
    const shouldCount = isOpenTask(task);
    const taskLabelNames = new Set<string>();
    for (const label of task.labels ?? []) {
      taskLabelNames.add(label.name);
      const current = labels.get(label.name) ?? {
        name: label.name,
        color: label.color,
        taskCount: 0,
      };
      if (!current.color && label.color) current.color = label.color;
      labels.set(label.name, current);
    }
    if (shouldCount) {
      for (const name of taskLabelNames) {
        const current = labels.get(name);
        if (current) current.taskCount += 1;
      }
    }

    const taskContexts = new Set(parseContexts(task.contexts));
    for (const name of taskContexts) {
      const current = contexts.get(name) ?? {
        name,
        color: "blue",
        taskCount: 0,
      };
      contexts.set(name, current);
      if (shouldCount) current.taskCount += 1;
    }
  }

  return {
    labels: sortedOptions(labels),
    contextLabels: sortedOptions(contexts),
  };
}


export function taskFacetLabelsToChipOptions(
  labels: Array<{ name: string; color?: string | null; count: number }> | undefined,
): TaskFilterChipOption[] {
  return (labels ?? []).map((label) => ({
    name: label.name,
    color: label.color,
    taskCount: label.count,
  }));
}

export function taskFacetBuiltInCounts(
  facets: { builtIn?: Array<{ value: string; count: number }> } | undefined,
): Partial<Record<FilterKey, number>> {
  const counts: Partial<Record<FilterKey, number>> = {};
  for (const item of facets?.builtIn ?? []) {
    if (isKnownFilterKey(item.value)) {
      counts[item.value] = item.count;
    }
  }
  return counts;
}

export function useTaskFilterChipOptionsFromTasks(tasks: Task[]): {
  labels: TaskFilterChipOption[];
  contextLabels: TaskFilterChipOption[];
} {
  return useMemo(() => deriveTaskFilterChipOptions(tasks), [tasks]);
}

export function useTaskFilterChipRows({
  tasks,
  filters,
  labels,
  contextLabels,
  builtInCounts,
  onEdit,
}: {
  tasks?: Task[];
  filters: UseTaskFiltersResult;
  labels: TaskFilterChipOption[];
  contextLabels: TaskFilterChipOption[];
  /** Server-provided counts. Falls back to deriving from tasks when omitted. */
  builtInCounts?: Partial<Record<FilterKey, number>>;
  onEdit?: (target: FilterChipEditTarget) => void;
}): TaskFilterChipRowConfig[] {
  const { t } = useI18n();

  const builtInCountsFromTasks = useMemo(() => {
    const out: Partial<Record<FilterKey, number>> = {};
    for (const f of FILTERS) {
      out[f.key] = (tasks ?? []).filter(f.match).length;
    }
    return out;
  }, [tasks]);
  const effectiveBuiltInCounts = builtInCounts ?? builtInCountsFromTasks;

  return useMemo(
    () => [
      {
        id: "built-in",
        title: t("filters.section.builtIn"),
        items: FILTERS.map((f) => ({
          id: f.key,
          label: t(f.labelKey),
          count: effectiveBuiltInCounts[f.key] ?? 0,
          icon: f.icon,
          active: filters.user.builtInFilterKey === f.key,
          onClick: () =>
            filters.setBuiltInFilterKey(
              filters.user.builtInFilterKey === f.key ? null : f.key,
            ),
        })),
      },
      {
        id: "labels",
        title: t("filters.section.labels"),
        emptyLabel: t("filters.allLabels"),
        emptyActive: filters.user.labelName === null,
        onEmptyClick: () => filters.setLabelName(null),
        emptyMessage: t("filters.labelsEmpty"),
        items: labels.map((label) => ({
          id: label.name,
          label: label.name,
          count: label.taskCount,
          icon: Tag,
          iconColor: label.color,
          active: filters.user.labelName === label.name,
          onClick: () =>
            filters.setLabelName(
              filters.user.labelName === label.name ? null : label.name,
            ),
          editLabel: onEdit ? t("labels.rename.action") : undefined,
          onEdit: onEdit
            ? () => onEdit({ name: label.name, kind: "label" })
            : undefined,
        })),
      },
      {
        id: "contexts",
        title: t("filters.section.contexts"),
        emptyLabel: t("filters.allContexts"),
        emptyActive: filters.user.contextName === null,
        onEmptyClick: () => filters.setContextName(null),
        emptyMessage: t("filters.contextsEmpty"),
        items: contextLabels.map((context) => ({
          id: context.name,
          label: context.name.replace(/^@+/, ""),
          count: context.taskCount,
          icon: AtSign,
          iconColor: context.color,
          active: filters.user.contextName === context.name,
          onClick: () =>
            filters.setContextName(
              filters.user.contextName === context.name ? null : context.name,
            ),
          editLabel: onEdit ? t("labels.rename.action") : undefined,
          onEdit: onEdit
            ? () => onEdit({ name: context.name, kind: "context" })
            : undefined,
        })),
      },
    ],
    [contextLabels, effectiveBuiltInCounts, filters, labels, onEdit, t],
  );
}
