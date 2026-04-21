import type { AgentTask, Card, ChecklistItem } from "@liaoran/shared";

import type { TranslationKey } from "@/locales";

export interface ChecklistEditState {
  editingItemId: string | null;
  editingText: string;
}

export function parseChecklist(value: string | null | undefined): ChecklistItem[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function serializeChecklist(items: ChecklistItem[]): string | null {
  return items.length > 0 ? JSON.stringify(items) : null;
}

export function startChecklistItemEdit(
  item: ChecklistItem,
  isLocked: boolean,
): ChecklistEditState {
  if (isLocked) return cancelChecklistItemEdit();
  return {
    editingItemId: item.id,
    editingText: item.text,
  };
}

export function cancelChecklistItemEdit(): ChecklistEditState {
  return {
    editingItemId: null,
    editingText: "",
  };
}

export function syncChecklistItemEdit(
  items: ChecklistItem[],
  state: ChecklistEditState,
  isLocked: boolean,
): ChecklistEditState {
  if (isLocked || !state.editingItemId) return cancelChecklistItemEdit();
  if (!items.some((item) => item.id === state.editingItemId)) {
    return cancelChecklistItemEdit();
  }
  return state;
}

const AGENT_TASK_STATUS_LABEL_KEYS: Record<AgentTask["status"], TranslationKey> = {
  pending: "board.agentQueued",
  running: "agent.running",
  completed: "agent.completed",
  failed: "agent.failed",
};

export function getAgentTaskStatusLabelKey(status: AgentTask["status"]): TranslationKey {
  return AGENT_TASK_STATUS_LABEL_KEYS[status];
}

export function shouldSubmitCardCommentShortcut(params: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
}): boolean {
  return params.key === "Enter" && (params.ctrlKey || params.metaKey);
}

export function getCardMemberPickerUsers<T extends { id: string; isBot: boolean }>(params: {
  users: T[];
  sessionUserId: string | null | undefined;
}): T[] {
  return params.users.filter(
    (user) => user.isBot || (!!params.sessionUserId && user.id === params.sessionUserId),
  );
}

function parseJsonStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function shouldShowForceRunAction(params: {
  cardStatus: Card["status"];
  blockedBy: string | null | undefined;
  hasRunnableAgent: boolean;
  isLocked: boolean;
  staleInProgress: boolean;
}): boolean {
  if (params.isLocked || !params.hasRunnableAgent) return false;
  if (params.staleInProgress || params.cardStatus === "discussion") return true;
  if (params.cardStatus !== "ready") return false;
  return parseJsonStringArray(params.blockedBy).length === 0;
}

export function shouldSkipDirectRunAfterForceRunPrep(params: {
  cardStatus: Card["status"];
  currentAssigneeId: string | null;
  runnableAgentId: string;
}): boolean {
  return (
    params.cardStatus === "in_progress" ||
    (params.cardStatus === "ready" && params.currentAssigneeId !== params.runnableAgentId)
  );
}

export function applyChecklistItemEdit(
  items: ChecklistItem[],
  state: ChecklistEditState,
): { updatedItems: ChecklistItem[] | null; nextState: ChecklistEditState } {
  if (!state.editingItemId) {
    return {
      updatedItems: null,
      nextState: cancelChecklistItemEdit(),
    };
  }

  const originalItem = items.find((item) => item.id === state.editingItemId);
  if (!originalItem) {
    return {
      updatedItems: null,
      nextState: cancelChecklistItemEdit(),
    };
  }

  const trimmed = state.editingText.trim();
  if (!trimmed || trimmed === originalItem.text) {
    return {
      updatedItems: null,
      nextState: cancelChecklistItemEdit(),
    };
  }

  return {
    updatedItems: items.map((item) =>
      item.id === state.editingItemId ? { ...item, text: trimmed } : item,
    ),
    nextState: cancelChecklistItemEdit(),
  };
}
