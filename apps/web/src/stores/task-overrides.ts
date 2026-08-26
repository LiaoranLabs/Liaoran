import type { Task } from "@liaoran/shared";
import { create } from "zustand";



interface TaskOverride {

  patch?: Partial<Task>;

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
