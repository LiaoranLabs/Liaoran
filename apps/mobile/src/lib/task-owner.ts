import type { Task } from "@liaoran/shared";
import type { OrganizationPerson } from "./use-organization-people";

export function organizationOwnerChoices(
  members: readonly OrganizationPerson[],
  currentUserId: string | null,
): OrganizationPerson[] {
  return [...members].sort((left, right) => {
    if (left.id === currentUserId) return -1;
    if (right.id === currentUserId) return 1;
    return left.name.localeCompare(right.name);
  });
}

export function humanOwnerPatch(
  assigneeId: string | null,
  wasBotOwned: boolean,
): Partial<Task> {
  return {
    assigneeId,
    ...(wasBotOwned ? { trigger: null } : {}),
  };
}

export async function applyHumanOwner(input: {
  assigneeId: string | null;
  wasBotOwned: boolean;
  stop?: () => Promise<unknown>;
  isCurrent: () => boolean;
  patch: (patch: Partial<Task>) => void;
}): Promise<boolean> {
  await input.stop?.();
  if (!input.isCurrent()) return false;
  input.patch(humanOwnerPatch(input.assigneeId, input.wasBotOwned));
  return true;
}
