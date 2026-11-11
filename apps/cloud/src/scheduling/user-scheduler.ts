import {
  recurringSchedulePatch,
  AUTOMATION_PAUSED_STATUSES,
  buildTaskReminderRequests,
  DAY_MS,
  nextRecurrenceOccurrenceAfter,
  REMINDER_DELIVERY_GRACE_MS,
  TaskRecurrenceSchema,
  isTaskEventControlActive,
  type ScheduleEvent,
  type SchedulerState,
  type SyncEntityRef,
  type Task,
  type TaskReminderSource,
} from "@liaoran/shared";
import { skipRecurringTask } from "../services/recurring-task-decision";

import type { EntityWriteEffects, TenantDb } from "../db";
import type { PostgresStore } from "../db/postgres";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../lib/billing/entitlements";
import { asBillingLimitError } from "../lib/billing/errors";
import { errorMessage, log } from "../lib/log";
import { isQuietTaskAssistant } from "../lib/task-automation-mode";
import {
  isUserActivityRecent,
  USER_ACTIVITY_PREFERENCE_KEY,
} from "../lib/user-activity";
import { getAgentUser } from "../services/agent";
import {
  scheduledTriggeredBrief,
  taskEventTriggeredBrief,
  startAgentExecutionRun,
} from "../services/agent-dispatch";
import { createComment } from "../services/comment";
import {
  checkTaskReminderPushReceipts,
  sendTaskReminderPushNotifications,
} from "../services/mobile-push";
import { createTaskReminderNotification } from "../services/notification";
import * as taskService from "../services/task";
import { USER_SCHEDULES } from "./definitions";
import {
  TASK_EVENT_PAGE_SIZE,
  TaskEventQueue,
  readTaskEventChanges,
  type QueuedTaskEvent,
  type TaskEventTarget,
} from "./task-events";
import { readOrCreateSyncGeneration } from "../sync/state";
import { isNotNull } from "drizzle-orm";
import * as schema from "../db/schema/tenant";
import {
  PushReceiptQueue,
  pushReceiptKey,
  type ClaimedPushReceipt,
} from "./push-receipts";
const REMINDER_USER_KEY = "reminders:userId";
const REMINDER_INTEGRITY_REPAIR_AT_KEY = "reminders:integrityRepairAt:v2";
const REMINDER_INTEGRITY_RETRY_AT_KEY = "reminders:integrityRetryAt";
const REMINDER_SOURCES = ["dueDate"] as const;
const AGENT_AUTO_RUN_COUNT_PREFIX = "agentAutoRun:";
const CAPPED_DISPATCH_PREFIX = "cappedDispatch:";
const PAUSED_TASK_STATUSES = new Set([
  "done",
  "archived",
  "blocked",
  "someday",
]);
const NON_STALL_DECLINE_REASONS = new Set([
  "agent_not_found",
  "task_has_active_task",
]);
const REMINDER_INTEGRITY_THROTTLE_MS = 60 * 60 * 1000;
const TASK_EVENT_INACTIVE_RETRY_MS = 60 * 60 * 1000;
const ALARM_TIME_BUDGET_MS = 20000;
const AUTO_DISPATCH_TIMEOUT_MS = 10000;
const ALARM_WATCHDOG_MS = 2 * 60000;
const ALARM_RETRY_FLOOR_MS = 60000;
const SLOW_ALARM_WARN_MS = 5000;
const SLOW_LIST_WARN_MS = 2000;
export type ReminderTask = Pick<Task, "id" | "title" | "status" | "dueDate"> & {
  recurrence?: unknown;
  assigneeId?: string | null;
  time?: string | null;
  timezone?: string | null;
};
interface StoredReminder {
  taskId: string;
  triggerAt: string;
  title: string;
  source: TaskReminderSource;
  dispatchOnly?: boolean;
  agentId?: string;
  retryAt?: string;
}
interface StoredCappedDispatch {
  taskId: string;
  agentId: string;
  triggerAt: string;
  retryAt: string;
}
type AutoDispatchResult =
  | {
      ok: true;
      skipped?: boolean;
    }
  | {
      ok: false;
      reason: string;
      message: string;
      retryAt?: Date;
    };
interface FireResult {
  fired: number;
  skipped: number;
  alarm: string | null;
}
interface ReminderPushFanout {
  notification: Awaited<ReturnType<typeof createTaskReminderNotification>>;
  taskId: string;
  source: TaskReminderSource;
}
type ResolveRunnableAgent = (
  assigneeId: string,
) => Promise<Awaited<ReturnType<typeof getAgentUser>> | null>;
const REMINDER_TASK_COLUMNS =
  "id, title, status, due_date, assignee_id, recurrence, time, timezone";
function rowToReminderTask(raw: unknown[]): ReminderTask {
  const [
    id,
    title,
    status,
    dueDate,
    assigneeId,
    recurrence,
    time,
    timezone,
  ] = raw as [
    string,
    string,
    ReminderTask["status"],
    string | null,
    string | null,
    string | null,
    string | null,
    string | null,
  ];
  return {
    id,
    title,
    status,
    dueDate: dueDate == null ? null : new Date(dueDate),
    assigneeId,
    recurrence,
    time,
    timezone,
  };
}
function nextStoredRecurrenceSchedule(
  recurrence: unknown,
  dueDate: Date,
  now: Date,
  task: ReminderTask,
): ReturnType<typeof recurringSchedulePatch> | null {
  const rule = TaskRecurrenceSchema.parse(
    typeof recurrence === "string" ? JSON.parse(recurrence) : recurrence,
  );
  const nextDue = nextRecurrenceOccurrenceAfter(rule, dueDate, now, task);
  return nextDue
    ? recurringSchedulePatch({ ...task, recurrence: rule }, nextDue)
    : null;
}
interface ReminderState {
  reminders: StoredReminder[];
  cappedDispatches: StoredCappedDispatch[];
  alarm: string | null;
}
function reminderKey(source: TaskReminderSource, taskId: string): string {
  return `reminder:${source}:${taskId}`;
}
function reminderFiredKey(source: TaskReminderSource, taskId: string): string {
  return `reminderFired:${source}:${taskId}`;
}
function reminderReadyAt(reminder: StoredReminder): string {
  return reminder.retryAt ?? reminder.triggerAt;
}
function cappedDispatchKey(taskId: string): string {
  return `${CAPPED_DISPATCH_PREFIX}${taskId}`;
}
function autoRunCapWindow(now: Date): {
  countKey: string;
  resetAt: Date;
} {
  const dayStartMs = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  return {
    countKey: `${AGENT_AUTO_RUN_COUNT_PREFIX}${new Date(dayStartMs)
      .toISOString()
      .slice(0, 10)}`,
    resetAt: new Date(dayStartMs + DAY_MS),
  };
}
interface SchedulerHost {
  database(): PostgresStore;
  prepare(userId: string): Promise<void>;
  tenantDb(userId: string): TenantDb;
  touchUserActivity(): Promise<void>;
  notify(): void;
}
export class UserScheduler {
  private readonly receipts: PushReceiptQueue;
  private readonly taskEvents: TaskEventQueue;
  private taskEventRecording: Promise<void> = Promise.resolve();
  private readonly dispatches = new Map<string, Promise<AutoDispatchResult>>();
  private watchdogAt: number | null = null;
  private reminderIntegrityRepairRunning = false;
  private knownReminderUserId: string | null = null;
  private knownIntegrityRepairedAt: number | null | undefined = undefined;
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
    private readonly host: SchedulerHost,
  ) {
    this.receipts = new PushReceiptQueue(ctx.storage);
    this.taskEvents = new TaskEventQueue(ctx.storage);
  }
  private get database(): PostgresStore {
    return this.host.database();
  }
  async restoreAlarm(): Promise<void> {
    const [alarm, userId] = await Promise.all([
      this.ctx.storage.getAlarm(),
      this.getUserId(),
    ]);
    // Constructor recovery performs only DO storage I/O.
    if (alarm == null && userId)
      await this.ctx.storage.setAlarm(Date.now() + ALARM_RETRY_FLOOR_MS);
  }
  async getUserId(): Promise<string | undefined> {
    return this.ctx.storage.get<string>(REMINDER_USER_KEY);
  }
  recordTaskEvents(userId: string, execution: EntityWriteEffects): Promise<void> {
    if (!execution.changed.some((ref) => ref.entity === "tasks")) {
      return Promise.resolve();
    }
    const record = async () => {
      await this.ctx.storage.put(REMINDER_USER_KEY, userId);
      const generation = await readOrCreateSyncGeneration(this.database.sql);
      let since = await this.taskEvents.cursor(generation);
      if (since === null) {
        await this.taskEvents.enqueue(
          generation, execution.head, [], [], new Date(),
        );
        await this.rearmAlarm();
        return;
      }
      let targets: TaskEventTarget[] | undefined;
      let queued = false;
      while (since < execution.head) {
        const changes = await readTaskEventChanges(
          this.database.sql,
          since,
          execution.head,
        );
        const head = changes.length === TASK_EVENT_PAGE_SIZE
          ? changes.at(-1)!.position
          : execution.head;
        if (changes.length) targets ??= await this.loadTaskEventTargets(userId);
        if (
          await this.taskEvents.enqueue(
            generation, head, changes, targets ?? [], new Date(),
          )
        )
          queued = true;
        since = head;
      }
      if (queued) await this.rearmAlarm();
    };
    const pending = this.taskEventRecording.then(record);
    this.taskEventRecording = pending.catch(() => undefined);
    return pending;
  }
  private loadTaskEventTargets(userId: string): Promise<TaskEventTarget[]> {
    return this.host
      .tenantDb(userId)
      .select({
        id: schema.tasks.id,
        title: schema.tasks.title,
        status: schema.tasks.status,
        assigneeId: schema.tasks.assigneeId,
        trigger: schema.tasks.trigger,
      })
      .from(schema.tasks)
      .where(isNotNull(schema.tasks.trigger));
  }
  async reconcileTask(
    userId: string,
    task: ReminderTask,
    now: Date,
  ): Promise<ReminderState> {
    await this.host.prepare(userId);
    await this.ctx.storage.put(REMINDER_USER_KEY, userId);
    await this.writeTaskReminderState(
      task.id,
      task,
      now,
      this.createRunnableAgentResolver(this.host.tenantDb(userId)),
    );
    return this.rearmAlarm();
  }
  async getState(): Promise<SchedulerState> {
    try {
      const [
        alarmAt,
        reminders,
        dispatches,
        receipts,
        repairedAt,
        owner,
        retryAt,
        taskEvents,
      ] = await Promise.all([
        this.getAlarmIso(),
        this.listReminders(),
        this.listCappedDispatches(),
        this.receipts.list(),
        this.ctx.storage.get<number>(REMINDER_INTEGRITY_REPAIR_AT_KEY),
        this.ctx.storage.get<string>(REMINDER_USER_KEY),
        this.ctx.storage.get<number>(REMINDER_INTEGRITY_RETRY_AT_KEY),
        this.taskEvents.list(),
      ]);
      const events: ScheduleEvent[] = [
        ...taskEvents.map((entry): ScheduleEvent => ({
          id: `taskEvent:${entry.taskId}`,
          ...USER_SCHEDULES.taskEvent,
          scheduledAt: entry.readyAt,
          targetId: entry.taskId,
          title: entry.title,
          callback: entry.event,
          intervalSeconds: null,
        })),
        ...reminders.map((reminder): ScheduleEvent => ({
          id: reminderKey(reminder.source, reminder.taskId),
          ...USER_SCHEDULES.taskReminder,
          scheduledAt: reminderReadyAt(reminder),
          targetId: reminder.taskId,
          title: reminder.title,
          callback: null,
          intervalSeconds: null,
        })),
        ...dispatches.map((dispatch): ScheduleEvent => ({
          id: cappedDispatchKey(dispatch.taskId),
          ...USER_SCHEDULES.dispatchRetry,
          scheduledAt: dispatch.retryAt,
          targetId: dispatch.taskId,
          title: null,
          callback: null,
          intervalSeconds: null,
        })),
        ...receipts.map((receipt): ScheduleEvent => ({
          id: pushReceiptKey(receipt.receiptId),
          ...USER_SCHEDULES.pushReceipt,
          scheduledAt: receipt.checkAfterAt,
          targetId: receipt.deviceId,
          title: null,
          callback: null,
          intervalSeconds: null,
        })),
      ];
      if (owner || repairedAt != null || retryAt != null) {
        let scheduledAt = alarmAt;
        if (retryAt != null) {
          scheduledAt = new Date(retryAt).toISOString();
        } else if (repairedAt != null) {
          scheduledAt = new Date(
            repairedAt + REMINDER_INTEGRITY_THROTTLE_MS,
          ).toISOString();
        }
        events.push({
          id: REMINDER_INTEGRITY_REPAIR_AT_KEY,
          ...USER_SCHEDULES.reminderIntegrity,
          scheduledAt,
          targetId: null,
          title: null,
          callback: null,
          intervalSeconds: REMINDER_INTEGRITY_THROTTLE_MS / 1000,
        });
      }
      events.sort((left, right) => {
        if (left.scheduledAt === right.scheduledAt) {
          return left.id.localeCompare(right.id);
        }
        if (left.scheduledAt == null) return 1;
        if (right.scheduledAt == null) return -1;
        return left.scheduledAt.localeCompare(right.scheduledAt);
      });
      return { alarmAt, events, error: null };
    } catch (error) {
      return { alarmAt: null, events: [], error: errorMessage(error) };
    }
  }
  async requestScheduleAction(
    userId: string,
    action: "wake" | "reconcile",
  ): Promise<{ accepted: true }> {
    if (action !== "wake" && action !== "reconcile") {
      throw new Error("Invalid scheduler action");
    }
    await this.ctx.storage.transaction(async (storage) => {
      await storage.put({
        "identity:userId": userId,
        [REMINDER_USER_KEY]: userId,
      });
      if (action === "reconcile") {
        await storage.delete(REMINDER_INTEGRITY_REPAIR_AT_KEY);
        await storage.delete(REMINDER_INTEGRITY_RETRY_AT_KEY);
      }
      const alarmAt = await storage.getAlarm();
      const now = Date.now();
      if (alarmAt == null || alarmAt > now) {
        await storage.setAlarm(now);
      }
    });
    this.knownReminderUserId = userId;
    if (action === "reconcile") this.knownIntegrityRepairedAt = null;
    return { accepted: true };
  }
  private createRunnableAgentResolver(db: TenantDb): ResolveRunnableAgent {
    const cache = new Map<string, Awaited<ReturnType<typeof getAgentUser>>>();
    return async (assigneeId) => {
      if (!cache.has(assigneeId)) {
        cache.set(assigneeId, await getAgentUser(db, assigneeId));
      }
      return cache.get(assigneeId) ?? null;
    };
  }
  private async writeTaskReminderState(
    taskId: string,
    task: ReminderTask | null,
    now: Date,
    resolveAgent: ResolveRunnableAgent,
  ): Promise<StoredReminder[]> {
    const isAutomation = Boolean(
      task?.assigneeId &&
      AUTOMATION_PAUSED_STATUSES.has(task.status) &&
      (await resolveAgent(task.assigneeId)),
    );
    const desired = new Map(
      (task
        ? buildTaskReminderRequests({
            task,
            now,
            sources: [...REMINDER_SOURCES],
            isAutomation,
          })
        : []
      ).map((reminder) => [reminder.source, reminder]),
    );
    const stored: StoredReminder[] = [];
    for (const source of REMINDER_SOURCES) {
      const key = reminderKey(source, taskId);
      const reminder = desired.get(source);
      if (reminder) {
        const triggerAt = reminder.triggerAt.toISOString();
        const fired = await this.ctx.storage.get<string>(
          reminderFiredKey(source, taskId),
        );
        if (fired === triggerAt) {
          await this.ctx.storage.delete(key);
          continue;
        }
        const entry = {
          taskId: reminder.taskId,
          title: reminder.title,
          source: reminder.source,
          triggerAt,
          ...(task?.assigneeId ? { agentId: task.assigneeId } : {}),
          ...(reminder.dispatchOnly ? { dispatchOnly: true } : {}),
        } satisfies StoredReminder;
        const previous = await this.ctx.storage.get<StoredReminder>(key);
        const queued: StoredReminder = { ...entry };
        if (
          previous?.triggerAt === triggerAt &&
          previous.agentId === queued.agentId &&
          previous.retryAt
        ) {
          queued.retryAt = previous.retryAt;
        }
        await this.ctx.storage.put(key, queued);
        stored.push(queued);
      } else {
        await this.ctx.storage.delete(key);
        await this.ctx.storage.delete(reminderFiredKey(source, taskId));
      }
    }
    return stored;
  }
  async reconcileChangedTasks(
    userId: string,
    changed: readonly SyncEntityRef[],
  ): Promise<void> {
    const taskIds = [
      ...new Set(
        changed
          .filter((ref) => ref.entity === "tasks")
          .map((ref) => ref.key[0]),
      ),
    ];
    if (taskIds.length === 0) return;
    try {
      await this.ctx.storage.put(REMINDER_USER_KEY, userId);
      const now = new Date();
      const tasksById = await this.readReminderTasks(taskIds);
      await this.reconcileReminderTaskSet(userId, taskIds, tasksById, now);
      await this.rearmAlarm();
    } catch (error) {
      await this.scheduleReminderIntegrityRepairRetry();
      throw error;
    }
  }
  private async reconcileReminderTaskSet(
    userId: string,
    taskIds: Iterable<string>,
    tasksById: Map<string, ReminderTask>,
    now: Date,
  ): Promise<StoredReminder[]> {
    const db = this.host.tenantDb(userId);
    const resolveAgent = this.createRunnableAgentResolver(db);
    const stored: StoredReminder[] = [];
    for (const taskId of taskIds) {
      const task = tasksById.get(taskId) ?? null;
      if (task) {
        await this.advanceStaleRecurringDue(db, resolveAgent, task, now);
      }
      stored.push(
        ...(await this.writeTaskReminderState(taskId, task, now, resolveAgent)),
      );
    }
    return stored;
  }
  private async advanceStaleRecurringDue(
    db: TenantDb,
    resolveAgent: ResolveRunnableAgent,
    task: ReminderTask,
    now: Date,
  ): Promise<void> {
    if (
      !task.assigneeId ||
      !task.dueDate ||
      typeof task.recurrence !== "string" ||
      task.recurrence.length === 0 ||
      PAUSED_TASK_STATUSES.has(task.status)
    ) {
      return;
    }
    const [currentRequest] = buildTaskReminderRequests({
      task,
      now,
      sources: ["dueDate"],
      futureOnly: false,
      isAutomation: true,
    });
    if (
      !currentRequest ||
      currentRequest.triggerAt.getTime() >=
        now.getTime() - REMINDER_DELIVERY_GRACE_MS
    ) {
      return;
    }
    let nextDue: ReturnType<typeof recurringSchedulePatch> | null = null;
    try {
      nextDue = nextStoredRecurrenceSchedule(
        task.recurrence,
        task.dueDate,
        now,
        task,
      );
    } catch {
      return;
    }
    if (!nextDue) return;
    if (!(await resolveAgent(task.assigneeId))) return;
    await taskService.updateTask(db, task.id, nextDue);
    Object.assign(task, nextDue);
  }
  private async readReminderTasks(
    taskIds: readonly string[],
  ): Promise<Map<string, ReminderTask>> {
    const tasks = new Map<string, ReminderTask>();
    const CHUNK = 50;
    for (let start = 0; start < taskIds.length; start += CHUNK) {
      const chunk = taskIds.slice(start, start + CHUNK);
      const rows = await this.database.sql.raw(
        `SELECT ${REMINDER_TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND id IN (${chunk.map((_, index) => `$${index + 1}`).join(", ")})`,
        chunk,
      );
      for (const raw of rows) {
        const task = rowToReminderTask(raw);
        tasks.set(task.id, task);
      }
    }
    return tasks;
  }
  private async readAllReminderTasks(): Promise<Map<string, ReminderTask>> {
    const rows = await this.database.sql.raw(
      `SELECT ${REMINDER_TASK_COLUMNS} FROM tasks WHERE deleted_at IS NULL AND archived_at IS NULL AND status <> 'archived' AND due_date IS NOT NULL`,
    );
    const tasks = new Map<string, ReminderTask>();
    for (const raw of rows) {
      const task = rowToReminderTask(raw);
      tasks.set(task.id, task);
    }
    return tasks;
  }
  private async reconcileReminderIntegrity(
    userId: string,
    now: Date,
  ): Promise<StoredReminder[]> {
    const [tasks, reminders] = await Promise.all([
      this.readAllReminderTasks(),
      this.listReminders(),
    ]);
    const taskIds = new Set<string>(tasks.keys());
    for (const reminder of reminders) taskIds.add(reminder.taskId);
    return this.reconcileReminderTaskSet(userId, taskIds, tasks, now);
  }
  private async activeReminderUserId(now: Date): Promise<string | null> {
    const userId = await this.ctx.storage.get<string>(REMINDER_USER_KEY);
    if (!userId) return null;
    return (await this.scheduledAutomationUserIsActive(userId, now))
      ? userId
      : null;
  }
  async repairActiveUserReminders(userId: string | null): Promise<void> {
    if (userId && userId !== this.knownReminderUserId) {
      await this.ctx.storage.put(REMINDER_USER_KEY, userId);
      this.knownReminderUserId = userId;
    }
    await this.host.touchUserActivity().catch(() => undefined);
    await this.runReminderIntegrityRepairIfDue(new Date(), true);
  }
  private async getIntegrityRepairedAt(): Promise<number | null> {
    if (this.knownIntegrityRepairedAt === undefined) {
      this.knownIntegrityRepairedAt =
        (await this.ctx.storage.get<number>(
          REMINDER_INTEGRITY_REPAIR_AT_KEY,
        )) ?? null;
    }
    return this.knownIntegrityRepairedAt;
  }
  private async ensureReminderIntegrityAlarm(at: number): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm == null || alarm > at) {
      await this.rearmAlarmVerified(at);
    }
  }
  private async scheduleReminderIntegrityRepairRetry(): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      await storage.delete(REMINDER_INTEGRITY_REPAIR_AT_KEY);
      await storage.put(
        REMINDER_INTEGRITY_RETRY_AT_KEY,
        Date.now() + ALARM_RETRY_FLOOR_MS,
      );
    });
    this.knownIntegrityRepairedAt = null;
    await this.rearmAlarm();
  }
  private async runReminderIntegrityRepairIfDue(
    now: Date,
    assumeActive = false,
    deadline = Date.now() + ALARM_TIME_BUDGET_MS,
  ): Promise<void> {
    if (this.reminderIntegrityRepairRunning) {
      return;
    }
    const requestedAt = Date.now();
    this.reminderIntegrityRepairRunning = true;
    try {
      const persistedAt = (await this.getIntegrityRepairedAt()) ?? 0;
      const persistedDueAt = persistedAt + REMINDER_INTEGRITY_THROTTLE_MS;
      if (persistedAt > 0 && requestedAt < persistedDueAt) {
        await this.ensureReminderIntegrityAlarm(persistedDueAt);
        return;
      }
      const retryAt = await this.ctx.storage.get<number>(
        REMINDER_INTEGRITY_RETRY_AT_KEY,
      );
      if (retryAt != null && requestedAt < retryAt) {
        await this.rearmAlarm();
        return;
      }
      if (Date.now() >= deadline) {
        await this.scheduleReminderIntegrityRepairRetry();
        return;
      }
      const userId = assumeActive
        ? ((await this.ctx.storage.get<string>(REMINDER_USER_KEY)) ?? null)
        : await this.activeReminderUserId(now);
      if (!userId) {
        this.knownIntegrityRepairedAt = null;
        await this.ctx.storage.delete(REMINDER_INTEGRITY_REPAIR_AT_KEY);
        await this.ctx.storage.delete(REMINDER_INTEGRITY_RETRY_AT_KEY);
        await this.rearmAlarmVerified();
        return;
      }
      const repairedAt = Date.now();
      const expected = await this.reconcileReminderIntegrity(userId, now);
      const state = await this.rearmAlarmVerified(
        repairedAt + REMINDER_INTEGRITY_THROTTLE_MS,
      );
      const reminderIdentity = (reminder: {
        source: string;
        taskId: string;
        triggerAt: string;
      }): string =>
        `${reminder.source}:${reminder.taskId}:${reminder.triggerAt}`;
      const actual = new Set(state.reminders.map(reminderIdentity));
      if (
        expected.some((reminder) => !actual.has(reminderIdentity(reminder)))
      ) {
        throw new Error("task reminder was not present after reconciliation");
      }
      await this.ctx.storage.transaction(async (storage) => {
        await storage.put(REMINDER_INTEGRITY_REPAIR_AT_KEY, repairedAt);
        await storage.delete(REMINDER_INTEGRITY_RETRY_AT_KEY);
      });
      this.knownIntegrityRepairedAt = repairedAt;
    } catch (error) {
      await this.scheduleReminderIntegrityRepairRetry();
      log.warn("user-data", "reminder integrity repair failed", {
        error: errorMessage(error),
      });
    } finally {
      this.reminderIntegrityRepairRunning = false;
    }
  }
  async alarm(): Promise<void> {
    this.watchdogAt = Date.now() + ALARM_WATCHDOG_MS;
    await this.ctx.storage.setAlarm(this.watchdogAt);
    try {
      await this.runDue(new Date(), true);
      this.watchdogAt = null;
      await this.rearmAlarm();
    } catch (error) {
      log.warn("user-data", "scheduler round failed", {
        error: errorMessage(error),
      });
      this.watchdogAt = Date.now() + ALARM_RETRY_FLOOR_MS;
      await this.ctx.storage.setAlarm(this.watchdogAt);
    }
  }
  private async listByPrefix<T>(
    prefix: string,
    sortKey: (entry: T) => string,
  ): Promise<T[]> {
    const entries = await this.ctx.storage.list<T>({ prefix });
    return [...entries.values()].sort((a, b) =>
      sortKey(a).localeCompare(sortKey(b)),
    );
  }
  private listReminders(): Promise<StoredReminder[]> {
    return this.listByPrefix<StoredReminder>("reminder:", reminderReadyAt);
  }
  private listCappedDispatches(): Promise<StoredCappedDispatch[]> {
    return this.listByPrefix<StoredCappedDispatch>(
      CAPPED_DISPATCH_PREFIX,
      (entry) => entry.retryAt,
    );
  }

  private async getAlarmIso(): Promise<string | null> {
    const alarm = await this.ctx.storage.getAlarm();
    return alarm == null ? null : new Date(alarm).toISOString();
  }
  async getReminderState(): Promise<ReminderState> {
    const [reminders, cappedDispatches, alarm] = await Promise.all([
      this.listReminders(),
      this.listCappedDispatches(),
      this.getAlarmIso(),
    ]);
    return { reminders, cappedDispatches, alarm };
  }
  private async rearmAlarm(
    options: { integrityDueAt?: number } = {},
  ): Promise<ReminderState> {
    const [reminders, cappedDispatches, receipts, repairedAt, retryAt, taskEvents] =
      await Promise.all([
        this.listReminders(),
        this.listCappedDispatches(),
        this.receipts.list(),
        this.ctx.storage.get<number>(REMINDER_INTEGRITY_REPAIR_AT_KEY),
        this.ctx.storage.get<number>(REMINDER_INTEGRITY_RETRY_AT_KEY),
        this.taskEvents.list(),
      ]);
    const integrityAt =
      options.integrityDueAt ??
      retryAt ??
      (repairedAt == null
        ? undefined
        : repairedAt + REMINDER_INTEGRITY_THROTTLE_MS);
    const candidates = [
      reminders[0] ? Date.parse(reminderReadyAt(reminders[0])) : undefined,
      cappedDispatches[0] ? Date.parse(cappedDispatches[0].retryAt) : undefined,
      receipts[0] ? Date.parse(receipts[0].checkAfterAt) : undefined,
      taskEvents[0] ? Date.parse(taskEvents[0].readyAt) : undefined,
      integrityAt,
      this.watchdogAt,
    ].filter((at): at is number => at != null);
    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return { reminders, cappedDispatches, alarm: null };
    }
    const at = Math.min(...candidates);
    await this.ctx.storage.setAlarm(at);
    return { reminders, cappedDispatches, alarm: new Date(at).toISOString() };
  }
  private async rearmAlarmVerified(
    integrityDueAt?: number,
  ): Promise<ReminderState> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const state = await this.rearmAlarm({ integrityDueAt });
      if ((await this.getAlarmIso()) === state.alarm) return state;
    }
    throw new Error("reminder alarm did not match the earliest queued event");
  }

  private schedulePushReceiptProcessing(
    userId: string,
    receipts: ClaimedPushReceipt[],
  ): void {
    if (receipts.length === 0) return;
    this.ctx.waitUntil(
      (async () => {
        try {
          const checkedIds = await checkTaskReminderPushReceipts(receipts, {
            postgres: this.env.HYPERDRIVE,
            userId,
          });
          await this.receipts.acknowledge(receipts, checkedIds);
        } catch (error) {
          log.warn("user-data", "push receipt check failed", {
            error: errorMessage(error),
          });
        } finally {
          await this.rearmAlarm();
        }
      })(),
    );
  }
  private async dispatchAutoAgentRun(
    db: TenantDb,
    userId: string,
    params: {
      taskId: string;
      agentId: string;
      brief: string;
      now: Date;
      quietScheduledAutomation?: boolean;
      triggerAt: string;
      taskEvent?: boolean;
    },
  ): Promise<AutoDispatchResult> {
    try {
      const entitlement = await resolveUserEntitlement(
        this.env.HYPERDRIVE,
        userId,
        params.now,
      );
      const limit = resolvePlanQuota(this.env, entitlement).agentAutoRunsPerDay;
      const { countKey, resetAt } = autoRunCapWindow(params.now);
      const count = (await this.ctx.storage.get<number>(countKey)) ?? 0;
      if (limit !== null && count >= limit) {
        log.warn("user-data", "agent auto-run daily cap hit", {
          context: "scheduled",
          taskId: params.taskId,
          agentId: params.agentId,
          plan: entitlement.plan,
          limit,
          count,
        });
        return {
          ok: false,
          reason: "auto_run_cap",
          message: `Daily autonomous-run cap reached (${count}/${limit} on the ${entitlement.plan} plan).`,
          retryAt: resetAt,
        };
      }
      if (
        !params.taskEvent && (await skipRecurringTask({
          env: this.env,
          db,
          taskId: params.taskId,
          agentId: params.agentId,
          triggerAt: params.triggerAt,
          now: params.now,
        }))
      )
        return { ok: true, skipped: true };
      const result = await startAgentExecutionRun(this.env, db, {
        userId,
        agentId: params.agentId,
        taskId: params.taskId,
        triggerCommentId: null,
        brief: params.brief,
        scheduledAutomation: true,
        quietScheduledAutomation: params.quietScheduledAutomation,
      });
      if (!result.ok) {
        log.info("user-data", "auto agent dispatch declined", {
          context: "scheduled",
          taskId: params.taskId,
          agentId: params.agentId,
          reason: result.reason,
        });
        return { ok: false, reason: result.reason, message: result.message };
      }
      await this.ctx.storage.transaction(async (storage) => {
        const current = (await storage.get<number>(countKey)) ?? 0;
        await storage.put(countKey, current + 1);
      });
      if (count === 0) {
        await this.ctx.storage.delete(
          autoRunCapWindow(new Date(params.now.getTime() - 2 * DAY_MS))
            .countKey,
        );
      }
      return { ok: true };
    } catch (err) {
      log.warn("user-data", "auto agent dispatch failed", {
        context: "scheduled",
        taskId: params.taskId,
        agentId: params.agentId,
        error: errorMessage(err),
      });
      const billing = asBillingLimitError(err);
      return billing
        ? { ok: false, reason: billing.code, message: billing.message }
        : { ok: false, reason: "dispatch_error", message: errorMessage(err) };
    }
  }
  private async raceAutoDispatch(
    dispatchPromise: Promise<AutoDispatchResult>,
    deadline: number,
  ): Promise<AutoDispatchResult | "timeout"> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        dispatchPromise,
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(
            () => resolve("timeout"),
            Math.max(
              0,
              Math.min(AUTO_DISPATCH_TIMEOUT_MS, deadline - Date.now()),
            ),
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  private async dispatchScheduledRun(
    db: TenantDb,
    userId: string,
    params: {
      task: ReminderTask;
      agentId: string;
      triggerAt: string;
      now: Date;
    },
    deadline: number,
    acknowledge: () => Promise<void>,
  ): Promise<AutoDispatchResult | "timeout"> {
    const { task } = params;
    return this.runExclusiveDispatch(
      task.id,
      deadline,
      { triggerAt: params.triggerAt },
      async () => {
      const quietScheduledAutomation = await isQuietTaskAssistant(task);
      const result = await this.dispatchAutoAgentRun(db, userId, {
        taskId: task.id,
        agentId: params.agentId,
        triggerAt: params.triggerAt,
        now: params.now,
        quietScheduledAutomation,
        brief: scheduledTriggeredBrief({
          taskId: task.id,
          triggerAt: params.triggerAt,
          recurring: task.recurrence != null,
          quietScheduledAutomation,
        }),
      });
      if (result.ok) await acknowledge();
      return result;
      },
    );
  }
  private async runExclusiveDispatch(
    taskId: string,
    deadline: number,
    logContext: Record<string, unknown>,
    run: () => Promise<AutoDispatchResult>,
  ): Promise<AutoDispatchResult | "timeout"> {
    if (this.dispatches.has(taskId) || Date.now() >= deadline)
      return "timeout";
    // Register before the first external await so another wake cannot start this task again.
    const dispatchPromise = run();
    this.dispatches.set(taskId, dispatchPromise);
    const settled = dispatchPromise.finally(() => {
      if (this.dispatches.get(taskId) === dispatchPromise)
        this.dispatches.delete(taskId);
    });
    const result = await this.raceAutoDispatch(settled, deadline);
    if (result === "timeout") {
      this.ctx.waitUntil(
        settled
          .then(async (outcome) => {
            if (!outcome.ok)
              log.info("user-data", "late scheduled dispatch declined", {
                taskId,
                ...logContext,
                reason: outcome.reason,
              });
            await this.rearmAlarm();
          })
          .catch(async (error) => {
            log.warn("user-data", "late scheduled dispatch failed", {
              taskId,
              error: errorMessage(error),
            });
            await this.rearmAlarm();
          }),
      );
    }
    return result;
  }
  private async surfaceScheduledRunDecline(
    db: TenantDb,
    params: {
      taskId: string;
      agentId: string;
      triggerAt: string;
      reason: string;
      message: string;
      recurring: boolean;
    },
  ): Promise<void> {
    await this.surfaceAutoRunDecline(db, {
      taskId: params.taskId,
      agentId: params.agentId,
      triggerLabel: `Scheduled run at ${params.triggerAt}`,
      reason: params.reason,
      message: params.message,
      resolutionHint: params.recurring
        ? "unblock it to re-arm the schedule at the next occurrence"
        : "unblock it and re-set its due date",
    });
  }
  private async deferCappedDispatch(
    db: TenantDb,
    params: {
      taskId: string;
      agentId: string;
      triggerAt: string;
      retryAt: Date;
      message: string;
    },
  ): Promise<void> {
    const retryAt = params.retryAt.toISOString();
    await this.ctx.storage.put(cappedDispatchKey(params.taskId), {
      taskId: params.taskId,
      agentId: params.agentId,
      triggerAt: params.triggerAt,
      retryAt,
    } satisfies StoredCappedDispatch);
    await createComment(db, {
      taskId: params.taskId,
      userId: params.agentId,
      text: `⏳ Scheduled run at ${params.triggerAt} is waiting on the daily run cap (${params.message})\n\nI'll retry automatically once the cap resets (${retryAt}).`,
    });
  }
  private async fireDueCappedDispatches(
    db: TenantDb,
    userId: string,
    now: Date,
    getUserIsActive: () => Promise<boolean>,
    deadline: number,
  ): Promise<{
    fired: number;
    pushFanouts: ReminderPushFanout[];
  }> {
    const due = (await this.listCappedDispatches()).filter(
      (entry) => new Date(entry.retryAt).getTime() <= now.getTime(),
    );
    let fired = 0;
    const pushFanouts: ReminderPushFanout[] = [];
    for (const entry of due) {
      if (Date.now() >= deadline) {
        await this.updateCappedDispatch(
          entry,
          new Date(Date.now() + ALARM_RETRY_FLOOR_MS),
        );
        continue;
      }
      const task = (await taskService.getTask(
        db,
        entry.taskId,
      )) as ReminderTask | null;
      if (
        !task ||
        task.assigneeId !== entry.agentId ||
        PAUSED_TASK_STATUSES.has(task.status)
      ) {
        await this.updateCappedDispatch(entry);
        continue;
      }
      const [currentRequest] = buildTaskReminderRequests({
        task,
        now,
        futureOnly: false,
        isAutomation: true,
      });
      if (
        !currentRequest ||
        currentRequest.triggerAt.toISOString() !== entry.triggerAt
      ) {
        await this.updateCappedDispatch(entry);
        continue;
      }
      if (!(await getUserIsActive())) {
        if (task.recurrence != null) {
          if (await this.advanceInactiveRecurringTask(db, task, now)) {
            await this.updateCappedDispatch(entry);
          } else {
            await this.updateCappedDispatch(
              entry,
              new Date(Date.now() + ALARM_RETRY_FLOOR_MS),
            );
          }
          continue;
        }
        if (!currentRequest.dispatchOnly) {
          const notification = await createTaskReminderNotification(db, {
            taskId: currentRequest.taskId,
            title: currentRequest.title,
            source: currentRequest.source,
            triggerAt: entry.triggerAt,
          });
          pushFanouts.push({
            notification,
            taskId: currentRequest.taskId,
            source: currentRequest.source,
          });
          fired++;
        }
        await this.updateCappedDispatch(entry);
        continue;
      }
      const raced = await this.dispatchScheduledRun(
        db,
        userId,
        {
          task,
          agentId: entry.agentId,
          triggerAt: entry.triggerAt,
          now,
        },
        deadline,
        () => this.updateCappedDispatch(entry),
      );
      if (raced === "timeout") {
        log.warn("user-data", "capped dispatch retry timed out", {
          taskId: entry.taskId,
          agentId: entry.agentId,
          triggerAt: entry.triggerAt,
        });
        await this.updateCappedDispatch(
          entry,
          new Date(Date.now() + ALARM_RETRY_FLOOR_MS),
        );
        continue;
      }
      if (raced.ok) {
        if (!raced.skipped) fired++;
        continue;
      }
      if (raced.retryAt) {
        await this.updateCappedDispatch(entry, raced.retryAt);
        continue;
      }
      await this.updateCappedDispatch(entry);
      if (NON_STALL_DECLINE_REASONS.has(raced.reason)) continue;
      await this.surfaceScheduledRunDecline(db, {
        taskId: entry.taskId,
        agentId: entry.agentId,
        triggerAt: entry.triggerAt,
        reason: raced.reason,
        message: raced.message,
        recurring: task.recurrence != null,
      });
    }
    return { fired, pushFanouts };
  }
  private async surfaceAutoRunDecline(
    db: TenantDb,
    params: {
      taskId: string;
      agentId: string;
      triggerLabel: string;
      reason: string;
      message: string;
      resolutionHint: string;
    },
  ): Promise<void> {
    const detail = `${params.triggerLabel} could not start (${params.reason}): ${params.message}`;
    await taskService.updateTask(db, params.taskId, {
      status: "blocked",
      blockerReason: detail,
    });
    await createComment(db, {
      taskId: params.taskId,
      userId: params.agentId,
      text: `⚠️ ${detail}\n\nI marked this task blocked — once the cause is resolved, ${params.resolutionHint}.`,
    });
  }
  private async consumeReminder(reminder: StoredReminder): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      const key = reminderKey(reminder.source, reminder.taskId);
      const current = await storage.get<StoredReminder>(key);
      if (
        current?.triggerAt !== reminder.triggerAt ||
        current.agentId !== reminder.agentId
      )
        return;
      await storage.put(
        reminderFiredKey(reminder.source, reminder.taskId),
        reminder.triggerAt,
      );
      await storage.delete(key);
    });
  }
  private async deferReminder(reminder: StoredReminder): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      const key = reminderKey(reminder.source, reminder.taskId);
      const current = await storage.get<StoredReminder>(key);
      if (
        current?.triggerAt !== reminder.triggerAt ||
        current.agentId !== reminder.agentId
      )
        return;
      await storage.put(key, {
        ...current,
        retryAt: new Date(Date.now() + ALARM_RETRY_FLOOR_MS).toISOString(),
      });
    });
  }
  private async updateCappedDispatch(
    entry: StoredCappedDispatch,
    retryAt?: Date,
  ): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      const key = cappedDispatchKey(entry.taskId);
      const current = await storage.get<StoredCappedDispatch>(key);
      if (
        current?.triggerAt !== entry.triggerAt ||
        current.agentId !== entry.agentId
      )
        return;
      if (retryAt)
        await storage.put(key, { ...current, retryAt: retryAt.toISOString() });
      else await storage.delete(key);
    });
  }
  private async scheduledAutomationUserIsActive(
    userId: string,
    now: Date,
  ): Promise<boolean> {
    try {
      const rows = await this.database.sql.raw(
        "SELECT value FROM user_preferences WHERE key = $1 LIMIT 1",
        [USER_ACTIVITY_PREFERENCE_KEY],
      );
      return isUserActivityRecent(rows[0]?.[0], now);
    } catch (err) {
      log.warn("user-data", "scheduled automation activity check failed", {
        userId,
        error: errorMessage(err),
      });
      return true;
    }
  }
  private async advanceInactiveRecurringTask(
    db: TenantDb,
    task: ReminderTask,
    now: Date,
  ): Promise<boolean> {
    if (task.recurrence == null || task.dueDate == null) return false;
    try {
      const nextDue = nextStoredRecurrenceSchedule(
        task.recurrence,
        new Date(task.dueDate),
        now,
        task,
      );
      if (nextDue) {
        await taskService.updateTask(db, task.id, nextDue);
      } else {
        await taskService.updateTask(db, task.id, {
          status: "done",
          recurrence: null,
        });
      }
      return true;
    } catch (err) {
      log.warn("user-data", "inactive recurring schedule could not advance", {
        taskId: task.id,
        error: errorMessage(err),
      });
      return false;
    }
  }
  private async fireDueReminders(
    db: TenantDb,
    userId: string,
    now: Date,
    getUserIsActive: () => Promise<boolean>,
    deadline: number,
  ): Promise<{
    fired: number;
    skipped: number;
    pushFanouts: ReminderPushFanout[];
  }> {
    const resolveAgent = this.createRunnableAgentResolver(db);
    const runStartedAt = Date.now();
    const reminders = await this.listReminders();
    const listMs = Date.now() - runStartedAt;
    const due = reminders.filter(
      (reminder) => Date.parse(reminderReadyAt(reminder)) <= now.getTime(),
    );
    let fired = 0;
    let skipped = 0;
    if (due.length === 0 && listMs > SLOW_LIST_WARN_MS) {
      log.warn("user-data", "slow reminder list", {
        listMs,
        reminderCount: reminders.length,
      });
    }
    const pushFanouts: ReminderPushFanout[] = [];
    const startedAt = Date.now();
    let deferred = false;
    let getTaskMs = 0;
    let dispatchTotalMs = 0;
    let notifyMs = 0;
    let slowestTaskId: string | null = null;
    let slowestReminderMs = 0;
    for (const reminder of due) {
      if (Date.now() >= deadline) {
        deferred = true;
        await this.deferReminder(reminder);
        continue;
      }
      const reminderStartedAt = Date.now();
      const getTaskStartedAt = Date.now();
      const task = (await taskService.getTask(
        db,
        reminder.taskId,
      )) as ReminderTask | null;
      getTaskMs += Date.now() - getTaskStartedAt;
      if (!task) {
        await this.ctx.storage.delete(
          reminderKey(reminder.source, reminder.taskId),
        );
        skipped++;
        continue;
      }
      const automationAssignee = task.assigneeId
        ? await resolveAgent(task.assigneeId)
        : null;
      const [request] = buildTaskReminderRequests({
        task,
        now,
        sources: [reminder.source],
        futureOnly: false,
        isAutomation: automationAssignee != null,
      });
      if (request?.triggerAt.toISOString() !== reminder.triggerAt) {
        await this.ctx.storage.delete(
          reminderKey(reminder.source, reminder.taskId),
        );
        skipped++;
        continue;
      }
      if (
        now.getTime() - new Date(reminder.triggerAt).getTime() >
        REMINDER_DELIVERY_GRACE_MS
      ) {
        await this.consumeReminder(reminder);
        skipped++;
        continue;
      }
      if (task.assigneeId && automationAssignee) {
        const userIsActive = await getUserIsActive();
        if (
          task.recurrence != null &&
          !userIsActive &&
          (await this.advanceInactiveRecurringTask(db, task, now))
        ) {
          await this.consumeReminder(reminder);
          skipped++;
          continue;
        }
        if (userIsActive) {
          const dispatchStartedAt = Date.now();
          const raced = await this.dispatchScheduledRun(
            db,
            userId,
            {
              task,
              agentId: task.assigneeId,
              triggerAt: reminder.triggerAt,
              now,
            },
            deadline,
            () => this.consumeReminder(reminder),
          );
          dispatchTotalMs += Date.now() - dispatchStartedAt;
          {
            const reminderMs = Date.now() - reminderStartedAt;
            if (reminderMs > slowestReminderMs) {
              slowestReminderMs = reminderMs;
              slowestTaskId = reminder.taskId;
            }
          }
          if (raced === "timeout") {
            log.warn("user-data", "auto agent dispatch timed out", {
              taskId: reminder.taskId,
              agentId: task.assigneeId,
              triggerAt: reminder.triggerAt,
            });
            deferred = true;
            await this.deferReminder(reminder);
            continue;
          }
          const dispatch = raced;
          if (dispatch.ok) {
            if (dispatch.skipped) skipped++;
            else fired++;
            continue;
          }
          if (dispatch.retryAt) {
            await this.deferCappedDispatch(db, {
              taskId: reminder.taskId,
              agentId: task.assigneeId,
              triggerAt: reminder.triggerAt,
              retryAt: dispatch.retryAt,
              message: dispatch.message,
            });
            await this.consumeReminder(reminder);
            skipped++;
            continue;
          }
          const permanentlySilent =
            task.recurrence != null || reminder.dispatchOnly === true;
          if (
            permanentlySilent &&
            !NON_STALL_DECLINE_REASONS.has(dispatch.reason)
          ) {
            const assigneeId = task.assigneeId;
            this.ctx.waitUntil(
              this.surfaceScheduledRunDecline(db, {
                taskId: reminder.taskId,
                agentId: assigneeId,
                triggerAt: reminder.triggerAt,
                reason: dispatch.reason,
                message: dispatch.message,
                recurring: task.recurrence != null,
              }).catch((err) => {
                log.warn("user-data", "auto-run decline surfacing failed", {
                  taskId: reminder.taskId,
                  error: errorMessage(err),
                });
              }),
            );
          }
        }
      }
      if (reminder.dispatchOnly) {
        await this.consumeReminder(reminder);
        skipped++;
        continue;
      }
      const notifyStartedAt = Date.now();
      const notification = await createTaskReminderNotification(db, {
        taskId: request.taskId,
        title: request.title,
        source: request.source,
        triggerAt: reminder.triggerAt,
      });
      notifyMs += Date.now() - notifyStartedAt;
      await this.consumeReminder(reminder);
      fired++;
      {
        const reminderMs = Date.now() - reminderStartedAt;
        if (reminderMs > slowestReminderMs) {
          slowestReminderMs = reminderMs;
          slowestTaskId = reminder.taskId;
        }
      }
      pushFanouts.push({
        notification,
        taskId: reminder.taskId,
        source: reminder.source,
      });
    }
    const loopMs = Date.now() - startedAt;
    if (deferred || listMs + loopMs > SLOW_ALARM_WARN_MS) {
      log.warn("user-data", "slow reminder alarm run", {
        listMs,
        loopMs,
        reminderCount: reminders.length,
        dueCount: due.length,
        fired,
        skipped,
        deferred,
        getTaskMs,
        dispatchTotalMs,
        notifyMs,
        slowestTaskId,
        slowestReminderMs,
      });
    }
    return { fired, skipped, pushFanouts };
  }
  async runDue(now: Date, includeMaintenance = false): Promise<FireResult> {
    const deadline = Date.now() + ALARM_TIME_BUDGET_MS;
    const userId = await this.getUserId();
    if (!userId) {
      await this.ctx.storage.deleteAlarm();
      return { fired: 0, skipped: 0, alarm: null };
    }

    // Claim before external I/O; every in-progress check keeps its retry in storage.
    const receipts = await this.receipts.claimDue(now);
    if (receipts.length > 0) {
      await this.rearmAlarm();
      this.schedulePushReceiptProcessing(userId, receipts);
    }

    await this.host.prepare(userId);
    const db = this.host.tenantDb(userId);
    let userActivity: Promise<boolean> | undefined;
    const getUserIsActive = () =>
      (userActivity ??= this.scheduledAutomationUserIsActive(userId, now));
    const taskEvents = await this.fireDueTaskEvents(
      db, userId, now, getUserIsActive, deadline,
    );
    const reminders = await this.fireDueReminders(
      db,
      userId,
      now,
      getUserIsActive,
      deadline,
    );
    const capped = await this.fireDueCappedDispatches(
      db,
      userId,
      now,
      getUserIsActive,
      deadline,
    );
    await this.rearmAlarm();
    this.schedulePushFanout(db, userId, [
      ...reminders.pushFanouts,
      ...capped.pushFanouts,
    ]);
    if (includeMaintenance)
      await this.runReminderIntegrityRepairIfDue(now, false, deadline);
    return {
      fired: reminders.fired + capped.fired + taskEvents,
      skipped: reminders.skipped,
      alarm: await this.getAlarmIso(),
    };
  }

  private async fireDueTaskEvents(
    db: TenantDb,
    userId: string,
    now: Date,
    userIsActive: () => Promise<boolean>,
    deadline: number,
  ): Promise<number> {
    const entries = await this.taskEvents.claimDue(now);
    let fired = 0;
    for (const entry of entries) {
      if (Date.now() >= deadline) break;
      const outcome = await this.runExclusiveDispatch(
        entry.taskId,
        deadline,
        { event: entry.event },
        () => this.dispatchTaskEvent(db, userId, entry, now, userIsActive),
      );
      if (outcome !== "timeout" && outcome.ok && !outcome.skipped) fired++;
    }
    return fired;
  }

  private async dispatchTaskEvent(
    db: TenantDb,
    userId: string,
    entry: QueuedTaskEvent,
    now: Date,
    userIsActive: () => Promise<boolean>,
  ): Promise<AutoDispatchResult> {
    const task = await taskService.getTask(db, entry.taskId);
    if (
      !task ||
      task.deletedAt ||
      task.purgedAt ||
      task.assigneeId !== entry.agentId ||
      !isTaskEventControlActive(task, entry.event)
    ) {
      await this.taskEvents.settle(entry);
      return { ok: true, skipped: true };
    }
    if (!(await userIsActive())) {
      await this.taskEvents.settle(
        entry,
        new Date(now.getTime() + TASK_EVENT_INACTIVE_RETRY_MS),
      );
      return { ok: true, skipped: true };
    }
    const result = await this.dispatchAutoAgentRun(db, userId, {
      taskId: entry.taskId,
      agentId: entry.agentId,
      triggerAt: now.toISOString(),
      now,
      taskEvent: true,
      quietScheduledAutomation: true,
      brief: taskEventTriggeredBrief(entry),
    });
    if (result.ok) {
      await this.taskEvents.settle(entry);
    } else {
      await this.taskEvents.settle(
        entry,
        result.retryAt ?? new Date(Date.now() + ALARM_RETRY_FLOOR_MS),
      );
    }
    return result;
  }
  private schedulePushFanout(
    db: TenantDb,
    userId: string,
    pushFanouts: ReminderPushFanout[],
  ): void {
    if (pushFanouts.length > 0) {
      this.host.notify();
      this.ctx.waitUntil(
        Promise.all(
          pushFanouts.map(({ notification, taskId, source }) =>
            sendTaskReminderPushNotifications(db, notification, {
              postgres: this.env.HYPERDRIVE,
              userId,
            })
              .then(async (receipts) => {
                await this.receipts.store(receipts);
                if (receipts.length > 0) await this.rearmAlarm();
              })
              .catch((err) => {
                log.warn("user-data", "task reminder push fanout failed", {
                  taskId,
                  source,
                  error: err instanceof Error ? err.message : String(err),
                });
              }),
          ),
        ).then(() => undefined),
      );
    }
  }
}
