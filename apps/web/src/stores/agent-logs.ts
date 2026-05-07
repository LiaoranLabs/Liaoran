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
  /**
   * Merge `logs` into the buffer for an agentTaskId, dedup'd by
   * `${step}:${type}`. Used to seed from disk on terminal open and on
   * each detail-poll tick — merging (not replacing) keeps live WS
   * events from being wiped when a polled response arrives empty
   * mid-run.
   */
  setLogs: (agentTaskId: string, logs: AgentStepLog[]) => void;
  clearLogs: (agentTaskId: string) => void;
};

const logKey = (entry: AgentStepLog) => `${entry.step}:${entry.type}`;

export const useAgentLogStore = create<AgentLogsState>()((set) => ({
  logs: {},
  pushLog: (agentTaskId, log) =>
    set((state) => {
      const existing = state.logs[agentTaskId] ?? [];
      const key = logKey(log);
      const filtered = existing.filter((e) => logKey(e) !== key);
      return {
        logs: { ...state.logs, [agentTaskId]: [...filtered, log] },
      };
    }),
  setLogs: (agentTaskId, incoming) =>
    set((state) => {
      const existing = state.logs[agentTaskId] ?? [];
      if (existing.length === 0) {
        return { logs: { ...state.logs, [agentTaskId]: incoming } };
      }
      const byKey = new Map<string, AgentStepLog>();
      for (const entry of existing) byKey.set(logKey(entry), entry);
      // Incoming wins on collision — disk is canonical for events that
      // already round-tripped through R2.
      for (const entry of incoming) byKey.set(logKey(entry), entry);
      return {
        logs: { ...state.logs, [agentTaskId]: [...byKey.values()] },
      };
    }),
  clearLogs: (agentTaskId) =>
    set((state) => {
      const { [agentTaskId]: _, ...rest } = state.logs;
      return { logs: rest };
    }),
}));
