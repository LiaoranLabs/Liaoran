import { create } from "zustand";

export interface AgentFieldChange {
  prev: unknown;
  next: unknown;
}

export interface AgentTaskChange {
  taskId: string;
  agentId: string;
  agentTaskId?: string;
  /** Field name → before/after pair. Merges across rapid updates: `prev`
   *  is preserved from the earliest sighting; `next` is overwritten. */
  changes: Record<string, AgentFieldChange>;
  ts: number;
}

interface AgentChangesState {
  byTaskId: Record<string, AgentTaskChange>;
  push: (incoming: AgentTaskChange) => void;
  clear: (taskId: string) => void;
}

export const useAgentChangesStore = create<AgentChangesState>((set) => ({
  byTaskId: {},
  push: (incoming) =>
    set((state) => {
      const existing = state.byTaskId[incoming.taskId];
      if (!existing) {
        return { byTaskId: { ...state.byTaskId, [incoming.taskId]: incoming } };
      }
      const merged: AgentTaskChange = {
        ...incoming,
        changes: { ...existing.changes },
      };
      for (const [field, change] of Object.entries(incoming.changes)) {
        const prior = existing.changes[field];
        merged.changes[field] = prior
          ? { prev: prior.prev, next: change.next }
          : change;
      }
      return { byTaskId: { ...state.byTaskId, [incoming.taskId]: merged } };
    }),
  clear: (taskId) =>
    set((state) => {
      if (!(taskId in state.byTaskId)) return state;
      const { [taskId]: _drop, ...rest } = state.byTaskId;
      void _drop;
      return { byTaskId: rest };
    }),
}));
