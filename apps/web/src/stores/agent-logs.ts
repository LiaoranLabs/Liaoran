import { create } from "zustand";
import type { AgentStepLog } from "@/hooks/use-agents";

const TERMINAL_TASK_KEY = "liaoran:terminalTaskId";

function persistTerminalTaskId(taskId: string | null) {
  if (taskId) {
    sessionStorage.setItem(TERMINAL_TASK_KEY, taskId);
  } else {
    sessionStorage.removeItem(TERMINAL_TASK_KEY);
  }
}

interface AgentLogState {
  /** taskId → live log entries */
  logs: Record<string, AgentStepLog[]>;
  /** Currently open terminal taskId */
  terminalTaskId: string | null;
  /** Card IDs that have an agent task queued (pending) */
  pendingCardIds: Set<string>;
  /** Card IDs that have an agent actively running */
  runningCardIds: Set<string>;
  /** Card IDs where the agent failed, with error and agentId */
  failedCards: Map<string, { error: string; agentId: string }>;
  /** cardId → { taskId, agentId } for accessing logs from cards */
  cardTaskMap: Map<string, { taskId: string; agentId: string }>;

  addLog: (taskId: string, entry: AgentStepLog) => void;
  openTerminal: (taskId: string) => void;
  closeTerminal: () => void;
  clearLogs: (taskId: string) => void;
  markCardPending: (cardId: string) => void;
  markCardRunning: (cardId: string, taskId: string, agentId: string) => void;
  markCardStopped: (cardId: string) => void;
  markCardFailed: (cardId: string, error: string, agentId: string) => void;
  clearCardFailed: (cardId: string) => void;
  hydrateBoardAgentStatus: (payload: {
    visibleCardIds: Iterable<string>;
    pendingCardIds: Iterable<string>;
    runningTasks: Iterable<{ cardId: string; taskId: string; agentId: string }>;
    preserveCardIds?: Iterable<string>;
  }) => void;
  resetAgentStatus: () => void;
}

export const useAgentLogStore = create<AgentLogState>((set) => ({
  logs: {},
  terminalTaskId: sessionStorage.getItem(TERMINAL_TASK_KEY),
  pendingCardIds: new Set(),
  runningCardIds: new Set(),
  failedCards: new Map(),
  cardTaskMap: new Map(),

  addLog: (taskId, entry) =>
    set((s) => ({
      logs: {
        ...s.logs,
        [taskId]: [...(s.logs[taskId] ?? []), entry],
      },
    })),

  openTerminal: (taskId) => {
    persistTerminalTaskId(taskId);
    set({ terminalTaskId: taskId });
  },
  closeTerminal: () => {
    persistTerminalTaskId(null);
    set({ terminalTaskId: null });
  },
  clearLogs: (taskId) =>
    set((s) => {
      const { [taskId]: _, ...rest } = s.logs;
      return { logs: rest };
    }),
  markCardPending: (cardId) =>
    set((s) => {
      const next = new Set(s.pendingCardIds);
      next.add(cardId);
      return { pendingCardIds: next };
    }),
  markCardRunning: (cardId, taskId, agentId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.add(cardId);
      const nextFailed = new Map(s.failedCards);
      nextFailed.delete(cardId);
      const nextMap = new Map(s.cardTaskMap);
      nextMap.set(cardId, { taskId, agentId });
      return { pendingCardIds: nextPending, runningCardIds: nextRunning, failedCards: nextFailed, cardTaskMap: nextMap };
    }),
  markCardStopped: (cardId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.delete(cardId);
      const nextMap = new Map(s.cardTaskMap);
      nextMap.delete(cardId);
      return { pendingCardIds: nextPending, runningCardIds: nextRunning, cardTaskMap: nextMap };
    }),
  markCardFailed: (cardId, error, agentId) =>
    set((s) => {
      const nextPending = new Set(s.pendingCardIds);
      nextPending.delete(cardId);
      const nextRunning = new Set(s.runningCardIds);
      nextRunning.delete(cardId);
      const nextFailed = new Map(s.failedCards);
      nextFailed.set(cardId, { error, agentId });
      return { pendingCardIds: nextPending, runningCardIds: nextRunning, failedCards: nextFailed };
    }),
  clearCardFailed: (cardId) =>
    set((s) => {
      const nextFailed = new Map(s.failedCards);
      nextFailed.delete(cardId);
      return { failedCards: nextFailed };
    }),
  hydrateBoardAgentStatus: ({ visibleCardIds, pendingCardIds, runningTasks, preserveCardIds }) =>
    set((s) => {
      const preservedCardIdSet = new Set(preserveCardIds ?? []);
      const nextPending = new Set(s.pendingCardIds);
      const nextRunning = new Set(s.runningCardIds);
      const nextFailed = new Map(s.failedCards);
      const nextMap = new Map(s.cardTaskMap);

      for (const cardId of visibleCardIds) {
        if (preservedCardIdSet.has(cardId)) {
          continue;
        }
        nextPending.delete(cardId);
        nextRunning.delete(cardId);
        nextFailed.delete(cardId);
        nextMap.delete(cardId);
      }

      for (const cardId of pendingCardIds) {
        if (preservedCardIdSet.has(cardId)) {
          continue;
        }
        nextPending.add(cardId);
        nextFailed.delete(cardId);
      }

      for (const { cardId, taskId, agentId } of runningTasks) {
        if (preservedCardIdSet.has(cardId)) {
          continue;
        }
        nextPending.delete(cardId);
        nextRunning.add(cardId);
        nextFailed.delete(cardId);
        nextMap.set(cardId, { taskId, agentId });
      }

      return { pendingCardIds: nextPending, runningCardIds: nextRunning, failedCards: nextFailed, cardTaskMap: nextMap };
    }),
  resetAgentStatus: () =>
    set({ pendingCardIds: new Set(), runningCardIds: new Set(), failedCards: new Map(), cardTaskMap: new Map() }),
}));
