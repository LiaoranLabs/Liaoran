import type { BotConfig, TaskStatus } from "@liaoran/shared";

export {
  addContext,
  normalizeContext,
  parseContexts,
  removeContext,
} from "@/lib/task-contexts";

export interface LiaoranAgentCandidate {
  id: string;
  botConfig: BotConfig | null;
}

export function isLiaoranAgent(agent: LiaoranAgentCandidate): boolean {
  return agent.botConfig?.persona === "liaoran";
}

export function findLiaoranAgent<T extends LiaoranAgentCandidate>(
  agents: T[],
): T | undefined {
  return agents.find(isLiaoranAgent);
}

export interface ChecklistItem {
  id: string;
  title: string;
  isCompleted: boolean;
}

export type TaskStateValue =
  | "inbox"
  | "next"
  | "waiting"
  | "scheduled"
  | "someday"
  | "reference"
  | "done"
  | "archived";

export type TaskPillVariant = TaskStateValue | "in_progress" | "blocked";

export function getTaskStateValue(task: {
  status: TaskStatus;
  dueDate?: unknown;
}): TaskStateValue {
  if (
    task.status === "waiting" ||
    task.status === "someday" ||
    task.status === "reference" ||
    task.status === "done" ||
    task.status === "archived"
  ) {
    return task.status;
  }
  if (task.dueDate) return "scheduled";
  if (task.status === "inbox") return "inbox";
  return "next";
}

export function getTaskPillVariant(task: {
  status: TaskStatus;
  dueDate?: unknown;
}): TaskPillVariant {
  if (task.status === "in_progress") return "in_progress";
  if (task.status === "blocked") return "blocked";
  return getTaskStateValue(task);
}

export interface ChecklistEditState {
  editingItemId: string | null;
  editingText: string;
}

export function parseChecklist(value: unknown): ChecklistItem[] {
  if (Array.isArray(value)) return value as ChecklistItem[];
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function startChecklistItemEdit(
  item: ChecklistItem,
  isLocked: boolean,
): ChecklistEditState {
  if (isLocked) return cancelChecklistItemEdit();
  return { editingItemId: item.id, editingText: item.title };
}

export function cancelChecklistItemEdit(): ChecklistEditState {
  return { editingItemId: null, editingText: "" };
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

export function applyChecklistItemEdit(
  items: ChecklistItem[],
  state: ChecklistEditState,
): { updatedItems: ChecklistItem[] | null; nextState: ChecklistEditState } {
  if (!state.editingItemId) {
    return { updatedItems: null, nextState: cancelChecklistItemEdit() };
  }
  const trimmed = state.editingText.trim();
  if (!trimmed) {
    return { updatedItems: null, nextState: state };
  }
  const updated = items.map((item) =>
    item.id === state.editingItemId ? { ...item, title: trimmed } : item,
  );
  return { updatedItems: updated, nextState: cancelChecklistItemEdit() };
}
