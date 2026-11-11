import type { ScheduleCategory, ScheduleEvent } from "@liaoran/shared";

export const USER_SCHEDULES = {
  taskReminder: { kind: "task_reminder", category: "task" },
  taskEvent: { kind: "task_event", category: "task" },
  dispatchRetry: { kind: "dispatch_retry", category: "task" },
  pushReceipt: { kind: "push_receipt", category: "delivery" },
  reminderIntegrity: { kind: "reminder_integrity", category: "maintenance" },
} as const satisfies Record<string, Pick<ScheduleEvent, "kind" | "category">>;

export const AGENT_SCHEDULES = {
  heartbeat: {
    callback: "gcHeartbeat",
    category: "maintenance",
    intervalSeconds: 7 * 24 * 60 * 60,
  },
  orphanCleanup: {
    callback: "gcOrphanWipe",
    category: "maintenance",
    delaySeconds: 7 * 24 * 60 * 60,
  },
  destroy: {
    callback: "gcDestroy",
    category: "maintenance",
    delaySeconds: 0,
  },
  pendingDiagnostic: {
    callback: "diagnoseStuckPending",
    category: "runtime",
    delaySeconds: 120,
  },
} as const;

export function agentScheduleCategory(
  callback: string | null,
): ScheduleCategory {
  const definition = Object.values(AGENT_SCHEDULES).find(
    (schedule) => schedule.callback === callback,
  );
  // SDK-owned callbacks are runtime work, not application maintenance.
  return definition?.category ?? "runtime";
}
