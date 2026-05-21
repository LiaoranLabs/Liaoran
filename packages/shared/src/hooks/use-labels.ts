import { useMemo } from "react";
import type { Label, LabelKind } from "../schemas/index";
import { useLiveQuery } from "@tanstack/react-db";
import { eq } from "@tanstack/db";
import { NONE_ID, toQueryState } from "./internal.ts";
// `.ts` extension required because this file has a node-runtime test
// (use-labels.test.ts). `node --experimental-strip-types` won't auto-
// resolve extensionless relative imports. Vite (web) + Metro (mobile)
// + the package's `allowImportingTsExtensions: true` all accept the
// explicit extension, so this is harmless to bundlers. Sibling hooks
// without runtime tests can omit the extension; if they ever get a
// direct test, copy this pattern.
import { useCollections } from "./use-collections-context.ts";
import { useTask } from "./use-tasks.ts";

export function useLabels(
  projectId: string | null | undefined,
  kind: LabelKind = "label",
) {
  const { labels: labelsCollection } = useCollections();
  const live = useLiveQuery(
    (q) => {
      let chain = q
        .from({ labels: labelsCollection })
        .where(({ labels }) => eq(labels.kind, kind));
      // projectId === null → caller wants ONLY global labels
      // projectId === undefined → caller wants all labels regardless of project
      // projectId === "<id>" → caller wants labels for that project
      if (projectId === null) {
        chain = chain.where(({ labels }) => eq(labels.projectId, null));
      } else if (projectId !== undefined) {
        chain = chain.where(({ labels }) => eq(labels.projectId, projectId));
      }
      return chain;
    },
    [projectId, kind, labelsCollection],
  );
  return { ...toQueryState(live), data: live.data ?? [] };
}

export function useLabel(labelName: string | null | undefined) {
  const { labels: labelsCollection } = useCollections();
  const live = useLiveQuery(
    (q) =>
      q
        .from({ labels: labelsCollection })
        .where(({ labels }) => eq(labels.name, labelName ?? NONE_ID))
        .findOne(),
    [labelName, labelsCollection],
  );
  return toQueryState(live, !!labelName);
}

export function useTaskLabels(
  taskId: string | null | undefined,
  kind: LabelKind = "label",
) {
  // Delegate the row lookup to useTask so the task collection has a
  // single read path. Post-filter the embedded labels by kind.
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

/**
 * Tasks bearing a given label. Client-derived over tasksCollection —
 * replaces the previous GET /labels/:name/tasks round-trip.
 */
export function useLabelTasks(labelName: string | null | undefined) {
  const { tasks: tasksCollection } = useCollections();
  const live = useLiveQuery(
    (q) => q.from({ tasks: tasksCollection }),
    [tasksCollection],
  );
  // Filter in JS — the labels array is an object array (Label[]), and
  // TanStack DB's where() doesn't support deep predicates over array
  // contents. The filter runs on already-loaded rows so it's cheap.
  // useLiveQuery returns the same `data` reference until the source
  // collection mutates, so the memo identity is stable across unrelated
  // re-renders.
  const filtered = useMemo(
    () =>
      labelName
        ? (live.data ?? []).filter((t) =>
            (t.labels ?? []).some((l) => l.name === labelName),
          )
        : undefined,
    [labelName, live.data],
  );
  return {
    data: filtered,
    isLoading:
      !!labelName && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}

export type LabelWithCount = Label & { taskCount: number };

/**
 * Labels with task counts, derived from tasksCollection. Replaces the
 * previous GET /labels/with-counts aggregate query.
 *
 * Filter semantics match useLabels: projectId === null → global only,
 * undefined → all, string → that project. `kind` filters on the label's
 * own kind (label vs context).
 */
export function useLabelsWithCounts(
  projectId: string | null | undefined,
  kind: LabelKind = "label",
) {
  const labels = useLabels(projectId, kind);
  const { tasks: tasksCollection } = useCollections();
  const tasksLive = useLiveQuery(
    (q) => q.from({ tasks: tasksCollection }),
    [tasksCollection],
  );

  const data = useMemo<LabelWithCount[]>(() => {
    const counts = new Map<string, number>();
    for (const t of tasksLive.data ?? []) {
      for (const l of t.labels ?? []) {
        if (l.kind !== kind) continue;
        counts.set(l.name, (counts.get(l.name) ?? 0) + 1);
      }
    }
    return (labels.data ?? []).map((l) => ({
      ...l,
      taskCount: counts.get(l.name) ?? 0,
    }));
  }, [labels.data, tasksLive.data, kind]);

  return {
    data,
    isLoading:
      labels.isLoading ||
      tasksLive.status === "loading" ||
      tasksLive.status === "idle",
    isError: labels.isError || tasksLive.status === "error",
  };
}
