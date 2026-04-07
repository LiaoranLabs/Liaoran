import { create } from "zustand";
import type { AgentStepLog } from "@/hooks/use-agents";

interface AgentLogState {
  /** taskId → live log entries */
  logs: Record<string, AgentStepLog[]>;
  /** Currently open terminal taskId */
  terminalTaskId: string | null;
  /** Card IDs that have an agent actively running */
  runningCardIds: Set<string>;

  addLog: (taskId: string, entry: AgentStepLog) => void;
  openTerminal: (taskId: string) => void;
  closeTerminal: () => void;
  clearLogs: (taskId: string) => void;
  markCardRunning: (cardId: string) => void;
  markCardStopped: (cardId: string) => void;
}

export const useAgentLogStore = create<AgentLogState>((set) => ({
  logs: {},
  terminalTaskId: null,
  runningCardIds: new Set(),

  addLog: (taskId, entry) =>
    set((s) => ({
      logs: {
        ...s.logs,
        [taskId]: [...(s.logs[taskId] ?? []), entry],
      },
    })),

  openTerminal: (taskId) => set({ terminalTaskId: taskId }),
  closeTerminal: () => set({ terminalTaskId: null }),
  clearLogs: (taskId) =>
    set((s) => {
      const { [taskId]: _, ...rest } = s.logs;
      return { logs: rest };
    }),
  markCardRunning: (cardId) =>
    set((s) => {
      const next = new Set(s.runningCardIds);
      next.add(cardId);
      return { runningCardIds: next };
    }),
  markCardStopped: (cardId) =>
    set((s) => {
      const next = new Set(s.runningCardIds);
      next.delete(cardId);
      return { runningCardIds: next };
    }),
}));
