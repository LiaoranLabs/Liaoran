import { useMemo } from "react";
import type { Label, LabelKind } from "../schemas/index";
import { useLocalDbSelector } from "./use-local-first-context.ts";
import { useTask } from "./use-tasks.ts";

export function useLabels(kind: LabelKind = "label") {
  const data = useLocalDbSelector(
    (db) => db.listLabels().filter((label) => label.kind === kind),
    [kind],
  );
  return { data, isLoading: false, isError: false };
}

export function useLabel(labelName: string | null | undefined) {
  const data = useLocalDbSelector(
    (db) =>
      labelName
        ? db.listLabels().find((label) => label.name === labelName)
        : undefined,
    [labelName],
  );
  return {
    data: labelName ? data : undefined,
    isLoading: false,
    isError: false,
  };
}

export function useTaskLabels(
  taskId: string | null | undefined,
  kind: LabelKind = "label",
) {
  const { data: task, isLoading, isError } = useTask(taskId);
  const labels = useMemo<Label[] | undefined>(
    () =>
      taskId
        ? ((task?.labels?.filter((l) => l.kind === kind) ?? []) as Label[])
        : undefined,
    [task, taskId, kind],
  );
  return { data: labels, isLoading, isError };
}

export function useLabelTasks(labelName: string | null | undefined) {
  const tasks = useLocalDbSelector((db) => db.listTasks());
  const filtered = useMemo(
    () =>
      labelName
        ? tasks.filter((t) =>
            (t.labels ?? []).some((l) => l.name === labelName),
          )
        : undefined,
    [labelName, tasks],
  );
  return {
    data: filtered,
    isLoading: false,
    isError: false,
  };
}

export type LabelWithCount = Label & { taskCount: number };

export function useLabelsWithCounts(kind: LabelKind = "label") {
  const labels = useLabels(kind);
  const tasks = useLocalDbSelector((db) => db.listTasks());

  const data = useMemo<LabelWithCount[]>(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) {
      for (const l of t.labels ?? []) {
        if (l.kind !== kind) continue;
        counts.set(l.name, (counts.get(l.name) ?? 0) + 1);
      }
    }
    return (labels.data ?? []).map((l) => ({
      ...l,
      taskCount: counts.get(l.name) ?? 0,
    }));
  }, [labels.data, tasks, kind]);

  return {
    data,
    isLoading: labels.isLoading,
    isError: labels.isError,
  };
}
