import type { TaskStatus } from "@liaoran/shared";
import type { TranslationKey } from "../locales";

type Translate = (key: TranslationKey) => string;

export type MobileStatusGroupId =
  | "open"
  | "blocked"
  | "reference"
  | "done"
  | "archived";

export interface MobileStatusGroup {
  id: MobileStatusGroupId;
  label: string;
  labelKey: TranslationKey;
  statuses: TaskStatus[];
  /** Raw status written when the user chooses this grouped status. */
  defaultStatus: TaskStatus;
}

export const MOBILE_STATUS_GROUPS: MobileStatusGroup[] = [
  {
    id: "open",
    label: "Open",
    labelKey: "mobile.status.open",
    statuses: ["inbox", "next", "in_progress", "someday"],
    defaultStatus: "next",
  },
  {
    id: "blocked",
    label: "Blocked",
    labelKey: "task.status.blocked",
    statuses: ["waiting", "blocked"],
    defaultStatus: "blocked",
  },
  {
    id: "reference",
    label: "Reference",
    labelKey: "task.status.reference",
    statuses: ["reference"],
    defaultStatus: "reference",
  },
  {
    id: "done",
    label: "Done",
    labelKey: "task.status.done",
    statuses: ["done"],
    defaultStatus: "done",
  },
  {
    id: "archived",
    label: "Archived",
    labelKey: "task.status.archived",
    statuses: ["archived"],
    defaultStatus: "archived",
  },
];

export const MOBILE_STATUS_GROUP_BY_ID = Object.fromEntries(
  MOBILE_STATUS_GROUPS.map((group) => [group.id, group]),
) as Record<MobileStatusGroupId, MobileStatusGroup>;

const MOBILE_STATUS_TO_GROUP = new Map<TaskStatus, MobileStatusGroup>(
  MOBILE_STATUS_GROUPS.flatMap((group) =>
    group.statuses.map((status) => [status, group] as const),
  ),
);

export function mobileStatusGroupForStatus(
  status: TaskStatus,
): MobileStatusGroup {
  return MOBILE_STATUS_TO_GROUP.get(status) ?? MOBILE_STATUS_GROUP_BY_ID.open;
}

export function isMobileStatusGroupActive(
  selected: TaskStatus[],
  group: MobileStatusGroup,
): boolean {
  if (selected.length === 0) return false;
  return group.statuses.every((status) => selected.includes(status));
}

export function toggleMobileStatusGroup(
  selected: TaskStatus[],
  group: MobileStatusGroup,
): TaskStatus[] {
  const selectedSet = new Set(selected);
  if (isMobileStatusGroupActive(selected, group)) {
    for (const status of group.statuses) selectedSet.delete(status);
  } else {
    for (const status of group.statuses) selectedSet.add(status);
  }

  return MOBILE_STATUS_GROUPS.flatMap((g) => g.statuses).filter((status) =>
    selectedSet.has(status),
  );
}

export function summarizeMobileStatusSelection(
  statuses: TaskStatus[],
  t?: Translate,
): string {
  if (statuses.length === 0) return t ? t("mobile.filters.statusAll") : "All";

  const selectedSet = new Set(statuses);
  const labels: string[] = [];

  for (const group of MOBILE_STATUS_GROUPS) {
    if (group.statuses.every((status) => selectedSet.has(status))) {
      labels.push(t ? t(group.labelKey) : group.label);
      for (const status of group.statuses) selectedSet.delete(status);
    }
  }

  labels.push(...selectedSet);
  return labels.join(", ");
}
