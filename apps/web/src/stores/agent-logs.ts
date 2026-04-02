import { create } from "zustand";
import type { AgentStepLog } from "@/hooks/use-agents";

interface AgentLogState {
  /** taskId → live log entries */
  logs: Record<string, AgentStepLog[]>;
  /** Currently open terminal taskId */
  terminalTaskId: string | null;

  addLog: (taskId: string, entry: AgentStepLog) => void;
  openTerminal: (taskId: string) => void;
  closeTerminal: () => void;
  clearLogs: (taskId: string) => void;
}

export const useAgentLogStore = create<AgentLogState>((set) => ({
  logs: {},
  terminalTaskId: null,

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
}));
