import type { Task } from "@liaoran/shared";
import {
  contextNamesFromLabels,
  filterLabelsByKind,
} from "@liaoran/shared/util/label-kind";
import { AtSign, Tag } from "lucide-react";
import { useMemo } from "react";
import type { UseTaskFiltersResult } from "@/hooks/use-task-filters";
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
  options: Map<
    string,
    { name: string; color?: string | null; taskCount: number }
  >,
): TaskFilterChipOption[] {
  return Array.from(options.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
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
    for (const label of filterLabelsByKind(task.labels, "label")) {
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

    const taskContexts = new Set(contextNamesFromLabels(task.labels));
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
  labels:
    Array<{ name: string; color?: string | null; count: number }> | undefined,
): TaskFilterChipOption[] {
  return (labels ?? []).map((label) => ({
    name: label.name,
    color: label.color,
    taskCount: label.count,
  }));
}

export function useTaskFilterChipOptionsFromTasks(tasks: Task[]): {
  labels: TaskFilterChipOption[];
  contextLabels: TaskFilterChipOption[];
} {
  return useMemo(() => deriveTaskFilterChipOptions(tasks), [tasks]);
}

function toggleSelected(values: string[], value: string): string[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

export function useTaskFilterChipRows({
  filters,
  labels,
  contextLabels,
  onEdit,
}: {
  filters: UseTaskFiltersResult;
  labels: TaskFilterChipOption[];
  contextLabels: TaskFilterChipOption[];
  onEdit?: (target: FilterChipEditTarget & { anchor: HTMLElement }) => void;
}): TaskFilterChipRowConfig[] {
  const { t } = useI18n();

  return useMemo(() => {
    const selectedLabels = new Set(filters.user.labels);
    const selectedContexts = new Set(filters.user.contexts);
    return [
      {
        id: "labels",
        title: t("filters.section.labels"),
        emptyLabel: t("filters.clearAll"),
        emptyActive: filters.user.labels.length === 0,
        onEmptyClick: () => filters.setLabels([]),
        emptyMessage: t("filters.labelsEmpty"),
        items: labels.map((label) => ({
          id: label.name,
          label: label.name,
          count: label.taskCount,
          icon: Tag,
          iconColor: label.color,
          active: selectedLabels.has(label.name),
          onClick: () =>
            filters.setLabels(toggleSelected(filters.user.labels, label.name)),
          editLabel: onEdit ? t("labels.rename.action") : undefined,
          onEdit: onEdit
            ? (anchor) => onEdit({ name: label.name, kind: "label", anchor })
            : undefined,
        })),
      },
      {
        id: "contexts",
        title: t("filters.section.contexts"),
        emptyLabel: t("filters.clearAll"),
        emptyActive: filters.user.contexts.length === 0,
        onEmptyClick: () => filters.setContexts([]),
        emptyMessage: t("filters.contextsEmpty"),
        items: contextLabels.map((context) => ({
          id: context.name,
          label: context.name.replace(/^@+/, ""),
          count: context.taskCount,
          icon: AtSign,
          iconColor: context.color,
          active: selectedContexts.has(context.name),
          onClick: () =>
            filters.setContexts(
              toggleSelected(filters.user.contexts, context.name),
            ),
          editLabel: onEdit ? t("labels.rename.action") : undefined,
          onEdit: onEdit
            ? (anchor) =>
                onEdit({ name: context.name, kind: "context", anchor })
            : undefined,
        })),
      },
    ];
  }, [contextLabels, filters, labels, onEdit, t]);
}
