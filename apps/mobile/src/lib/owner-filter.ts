import {
  taskOwnerForMember,
  taskOwnerMemberId,
  type TaskOwnerFilter,
} from "@liaoran/shared";
import type { TranslationKey } from "../locales";
import type { OrganizationPerson } from "./use-organization-people";

type Translate = (key: TranslationKey) => string;
export type OwnerFilterIcon = "all" | "unassigned" | "human" | "liaoran";
export type OwnerFilterGroup = "scope" | "people" | "agent";
export interface OwnerFilterOption {
  owner: TaskOwnerFilter;
  label: string;
  icon: OwnerFilterIcon;
  group: OwnerFilterGroup;
}

export function ownerFilterOptions(
  organization: boolean,
  people: readonly OrganizationPerson[],
  currentUserId: string | null,
  t: Translate,
): OwnerFilterOption[] {
  const options: OwnerFilterOption[] = [
    {
      owner: "all",
      label: t("filters.owner.all"),
      icon: "all",
      group: organization ? "scope" : "people",
    },
  ];
  if (organization) {
    options.push({
      owner: "unassigned",
      label: t("task.owner.unassigned"),
      icon: "unassigned",
      group: "scope",
    });
  }
  options.push({
    owner: "mine",
    label: t("filters.owner.mine"),
    icon: "human",
    group: "people",
  });
  if (organization) {
    options.push(
      ...people
        .filter((person) => person.id !== currentUserId)
        .map(
          (person): OwnerFilterOption => ({
            owner: taskOwnerForMember(person.id),
            label: person.name,
            icon: "human",
            group: "people",
          }),
        )
        .sort((left, right) => left.label.localeCompare(right.label)),
    );
  }
  options.push({
    owner: "liaoran",
    label: t("filters.owner.liaoran"),
    icon: "liaoran",
    group: "agent",
  });
  return options;
}

export function ownerFilterPresentation(
  owner: TaskOwnerFilter,
  people: readonly OrganizationPerson[],
  t: Translate,
): Pick<OwnerFilterOption, "label" | "icon"> {
  const memberId = taskOwnerMemberId(owner);
  if (memberId !== null)
    return {
      label:
        people.find((person) => person.id === memberId)?.name ??
        t("task.owner.membersUnavailable"),
      icon: "human",
    };
  if (owner === "liaoran")
    return { label: t("filters.owner.liaoran"), icon: "liaoran" };
  if (owner === "mine")
    return { label: t("filters.owner.mine"), icon: "human" };
  if (owner === "unassigned")
    return { label: t("task.owner.unassigned"), icon: "unassigned" };
  return { label: t("filters.owner.title"), icon: "all" };
}

/** Toggle one owner; an empty selection represents all owners. */
export function toggleOwnerFilter(
  owners: readonly TaskOwnerFilter[],
  owner: TaskOwnerFilter,
): TaskOwnerFilter[] {
  if (owner === "all") return [];
  return owners.includes(owner)
    ? owners.filter((value) => value !== owner && value !== "all")
    : [...owners.filter((value) => value !== "all"), owner];
}
