import type { CreateLocalTaskInput } from "@liaoran/shared";

type TaskDraft = Omit<CreateLocalTaskInput, "dueDate" | "startDate"> & {
  dueDate?: Date | string | null;
  startDate?: Date | string | null;
};

export function taskCreateInputForSpace(
  draft: TaskDraft,
  defaultOwnerId?: string,
): CreateLocalTaskInput {
  return {
    ...draft,
    dueDate: draft.dueDate ? new Date(draft.dueDate) : null,
    startDate: draft.startDate ? new Date(draft.startDate) : null,
    assigneeId:
      draft.assigneeId === undefined ? defaultOwnerId : draft.assigneeId,
  };
}
