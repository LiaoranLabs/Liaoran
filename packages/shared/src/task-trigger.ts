import type { Task, TaskTriggerCondition } from "./schemas/index.ts";
import { labelKindOf, normalizeContextName } from "./util/label-kind.ts";

export type TriggerCandidate = Pick<
  Task,
  | "kind"
  | "status"
  | "projectId"
  | "priority"
  | "dueDate"
  | "description"
  | "labels"
  | "trigger"
>;

/** One predicate per condition field — the mapped-type key set forces
 * this table to stay in lockstep with TaskTriggerConditionSchema. */
const CONDITION_CHECKS: {
  [K in keyof Required<TaskTriggerCondition>]: (
    task: TriggerCandidate,
    value: Exclude<TaskTriggerCondition[K], undefined>,
  ) => boolean;
} = {
  status: (task, value) => task.status === value,
  projectId: (task, value) => (task.projectId ?? null) === value,
  priority: (task, value) => (task.priority ?? null) === value,
  hasDueDate: (task, value) => (task.dueDate != null) === value,
  hasDescription: (task, value) =>
    ((task.description ?? "").trim().length > 0) === value,
  // Mirrors list-filter semantics (matchesTaskLabels/matchesTaskContexts):
  // case-insensitive, "@name" matches context labels, a plain name
  // matches label-kind labels.
  labelIncludes: (task, value) => {
    const labels = task.labels ?? [];
    if (value.trim().startsWith("@")) {
      const needle = (normalizeContextName(value) ?? "").toLowerCase();
      return labels.some(
        (label) =>
          labelKindOf(label) === "context" &&
          (normalizeContextName(label.name) ?? "").toLowerCase() === needle,
      );
    }
    const needle = value.toLowerCase();
    return labels.some(
      (label) =>
        labelKindOf(label) === "label" && label.name.toLowerCase() === needle,
    );
  },
};

const CONDITION_KEYS = Object.keys(
  CONDITION_CHECKS,
) as (keyof typeof CONDITION_CHECKS)[];

/**
 * AND-match a candidate task against an automation condition. Omitted
 * field = don't care; `null` on nullable fields = "must be empty".
 * An absent condition matches everything.
 */
export function matchesTriggerCondition(
  task: TriggerCandidate,
  condition: TaskTriggerCondition | null | undefined,
): boolean {
  if (!condition) return true;
  return CONDITION_KEYS.every((key) => {
    const value = condition[key];
    return value === undefined || CONDITION_CHECKS[key](task, value as never);
  });
}

/**
 * Whether a newly created task may set off `task.created` automations.
 * Tasks that themselves hold a trigger are excluded, so importing or
 * creating an automation rule can't cascade into other rules. The kind
 * check guards future non-user task kinds; today the real
 * automation → agent → task → automation recursion brake is that only
 * client-pushed creations emit the created event — server-born tasks
 * (agent tools) never do (see EntityPushExecution.createdTaskIds).
 */
export function taskCanTriggerAutomations(
  task: Pick<Task, "kind" | "trigger">,
): boolean {
  return task.kind === "user" && task.trigger == null;
}
