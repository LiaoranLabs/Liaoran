import type { Task } from "@liaoran/shared";
import { create } from "zustand";

/**
 * Per-task optimistic override layer. Mirrors the kanban-board's
 * `taskPreview` pattern, scoped per-row and globally addressable so
 * any consumer (TaskItem click handlers, useTaskFilters merge) can
 * read or mutate the same store.
 *
 * Why this exists alongside TanStack DB's own optimistic state:
 * the collection's optimistic write *should* propagate through the
 * live query → applyFilters → render chain in < 16ms, but on some
 * filter views the perceived response feels network-bound. This
 * store gives us a deterministic, network-independent override path
 * for click actions (status flips, archive) — we set the override
 * before firing the mutation, render reflects it immediately, and
 * we clear it once the mutation settles either way.
 */

interface TaskOverride {
  /** Field patch to merge into the live task. */
  patch?: Partial<Task>;
  /** Tombstone — filter this task out of every list. */
  deleted?: boolean;
}

interface TaskOverridesState {
  overrides: Map<string, TaskOverride>;
  setPatch: (taskId: string, patch: Partial<Task>) => void;
  setDeleted: (taskId: string) => void;
  clear: (taskId: string) => void;
}

export const useTaskOverridesStore = create<TaskOverridesState>((set) => ({
  overrides: new Map(),
  setPatch: (taskId, patch) =>
    set((state) => {
      const next = new Map(state.overrides);
      const existing = next.get(taskId) ?? {};
      next.set(taskId, { ...existing, patch: { ...existing.patch, ...patch } });
      return { overrides: next };
    }),
  setDeleted: (taskId) =>
    set((state) => {
      const next = new Map(state.overrides);
      next.set(taskId, { ...next.get(taskId), deleted: true });
      return { overrides: next };
    }),
  clear: (taskId) =>
    set((state) => {
      if (!state.overrides.has(taskId)) return state;
      const next = new Map(state.overrides);
      next.delete(taskId);
      return { overrides: next };
    }),
}));

/**
 * Apply overrides to a task list: drop tombstoned ids, merge patches
 * into the rest. Returns the original array when there are no
 * overrides — referentially stable so memoized consumers don't churn.
 */
export function mergeTaskOverrides(
  tasks: Task[],
  overrides: Map<string, TaskOverride>,
): Task[] {
  if (overrides.size === 0) return tasks;
  const merged: Task[] = [];
  for (const task of tasks) {
    const override = overrides.get(task.id);
    if (!override) {
      merged.push(task);
      continue;
    }
    if (override.deleted) continue;
    merged.push(override.patch ? { ...task, ...override.patch } : task);
  }
  return merged;
}
