import {
  ownerFiltersForSpace,
  taskOwnerForMember,
  taskOwnerMemberId,
  type TaskOwnerFilter,
  type TaskOwnerFilterValue,
} from "@liaoran/shared";
import type { TranslationKey } from "@/locales/schema";
import type { TaskOwnerMember } from "@/hooks/use-task-owners";

export function taskFilterScopeKey(
  userId: string,
  spaceId: string,
  pageKey: string,
): string {
  return JSON.stringify([userId, spaceId, pageKey]);
}

export interface OwnerFilterOption {
  value: TaskOwnerFilter;
  label: string;
  icon: "all" | "unassigned" | "person" | "agent";
  disabled?: boolean;
}

export function taskOwnerFilterOptions({
  organization,
  owner,
  members,
  currentUserId,
  currentUserName,
  translate,
  loading,
}: {
  organization: boolean;
  owner: TaskOwnerFilterValue;
  members: readonly TaskOwnerMember[];
  currentUserId: string;
  currentUserName: string;
  translate: (key: TranslationKey) => string;
  loading: boolean;
}): { options: OwnerFilterOption[]; selected: OwnerFilterOption[] } {
  const values = ownerFiltersForSpace(owner, organization);
  const options: OwnerFilterOption[] = [
    { value: "all", label: translate("filters.owner.all"), icon: "all" },
  ];
  if (organization) {
    options.push({
      value: "unassigned",
      label: translate("task.owner.unassigned"),
      icon: "unassigned",
    });
  }
  options.push({
    value: "mine",
    label: translate("filters.owner.mine"),
    icon: "person",
  });
  if (organization) {
    options.push(
      ...members
        .filter((member) => member.id !== currentUserId)
        .map((member) => ({
          value: taskOwnerForMember(member.id),
          label: member.name || member.email,
          icon: "person" as const,
        })),
    );
    for (const value of values) {
    const memberId = taskOwnerMemberId(value);
    if (memberId && !options.some((option) => option.value === value)) {
      const member = members.find((entry) => entry.id === memberId);
      const name = member?.name || member?.email || currentUserName;
      const label =
        memberId === currentUserId
          ? translate("task.owner.self").replace("{name}", name)
          : translate(
              loading ? "common.loading" : "task.owner.membersUnavailable",
            );
      options.push({
        value,
        label,
        icon: "person",
        disabled: memberId !== currentUserId,
      });
    }
    }
  }
  options.push({
    value: "liaoran",
    label: translate("filters.owner.liaoran"),
    icon: "agent",
  });
  const selected = values.flatMap((value) => {
    const option = options.find((item) => item.value === value);
    return option ? [option] : [];
  });
  return { options, selected };
}
