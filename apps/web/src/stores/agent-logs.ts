import { create } from "zustand";

export interface AgentStepLog {
  step: number;
  type: string;
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
  text?: string;
  timestamp: string;
}

type AgentLogsState = {
  /** Live log entries indexed by agentTaskId. */
  logs: Record<string, AgentStepLog[]>;
  pushLog: (agentTaskId: string, log: AgentStepLog) => void;
  /** Replace the buffer for an agentTaskId — useful when seeding from disk. */
  setLogs: (agentTaskId: string, logs: AgentStepLog[]) => void;
  clearLogs: (agentTaskId: string) => void;
};

export const useAgentLogStore = create<AgentLogsState>()((set) => ({
  logs: {},
  pushLog: (agentTaskId, log) =>
    set((state) => {
      const existing = state.logs[agentTaskId] ?? [];
      // Dedup by step+type so a refetched + live merge stays clean.
      const key = `${log.step}:${log.type}`;
      const filtered = existing.filter(
        (e) => `${e.step}:${e.type}` !== key,
      );
      return {
        logs: { ...state.logs, [agentTaskId]: [...filtered, log] },
      };
    }),
  setLogs: (agentTaskId, logs) =>
    set((state) => ({ logs: { ...state.logs, [agentTaskId]: logs } })),
  clearLogs: (agentTaskId) =>
    set((state) => {
      const { [agentTaskId]: _, ...rest } = state.logs;
      return { logs: rest };
    }),
}));
