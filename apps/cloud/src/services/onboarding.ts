import {
  translate,
  type BackofficeWorkLoopResponse,
  type Locale,
  type TranslationKey,
} from "@liaoran/shared";
import {
  TaskSourceContentSchema,
  type TaskSourceContent,
} from "@liaoran/shared/util/task-source";
import { isDeepStrictEqual } from "node:util";
import * as schema from "../db/schema/tenant";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import { workLoopTaskId } from "../lib/task-automation-mode";
import { listAgents } from "./agent";
import * as taskService from "./task";

import {
  runEntitySyncTransaction,
  type TenantDb as Db,
} from "../db";

const GUIDE_STEP_KEYS = [
  "onboarding.task.guide.step1",
  "onboarding.task.guide.step2",
  "onboarding.task.guide.step3",
  "onboarding.task.guide.step4",
] as const satisfies readonly TranslationKey[];

export class OnboardingAgentMissingError extends Error {
  constructor() {
    super("Cannot seed onboarding without the default Liaoran agent");
  }
}

type TaskRow = typeof schema.tasks.$inferInsert;

async function defaultOnboardingTasks(
  db: Db,
  locale: Locale,
  now: number,
): Promise<[TaskRow, TaskRow]> {
  const t = (key: TranslationKey) => translate(locale, key);
  const dutyTitle = t("onboarding.task.duty.title");
  const [defaultAgent] = await listAgents(db, { persona: "liaoran" });
  if (!defaultAgent) throw new OnboardingAgentMissingError();

  const [guideId, dutyId, ...checklistIds] = await Promise.all([
    deriveStableEntityId("onboarding-guide", defaultAgent.id),
    workLoopTaskId(defaultAgent.id),
    ...GUIDE_STEP_KEYS.map((_, index) =>
      deriveStableEntityId(
        "onboarding-guide-step",
        defaultAgent.id,
        String(index),
      ),
    ),
  ]);

  const checklist = GUIDE_STEP_KEYS.map((key, index) => ({
    id: checklistIds[index]!,
    title: t(key).replaceAll("{dutyTitle}", dutyTitle),
    isCompleted: false,
  }));
  const guideCreatedAt = new Date(now).toISOString();
  const dutyCreatedAt = new Date(now - 1000).toISOString();

  return [
    {
      id: guideId,
      title: t("onboarding.task.guide.title"),
      description: t("onboarding.task.guide.description"),
      checklist: JSON.stringify(checklist),
      status: "inbox",
      kind: "user",
      createdAt: guideCreatedAt,
      updatedAt: guideCreatedAt,
    },
    {
      id: dutyId,
      title: dutyTitle,
      description: t("onboarding.task.duty.description"),
      status: "next",
      kind: "user",
      assigneeId: defaultAgent.id,
      dueDate: null,
      time: null,
      timezone: null,
      alarmEnabled: 0,
      recurrence: null,
      trigger: JSON.stringify({ event: "task.created", enabled: true }),
      createdAt: dutyCreatedAt,
      updatedAt: dutyCreatedAt,
    },
  ];
}

export async function seedOnboardingTasks(
  db: Db,
  locale: Locale,
): Promise<{ created: boolean }> {
  const [existingTask] = await db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .limit(1);
  if (existingTask) return { created: false };

  const rows = await defaultOnboardingTasks(db, locale, Date.now());
  const [createdRows] = await runEntitySyncTransaction(db, [
    {
      entity: "tasks",
      statement: (tx) =>
        tx
          .insert(schema.tasks)
          .values(rows)
          .onConflictDoNothing()
          .returning({ id: schema.tasks.id }),
    },
  ]);
  return { created: createdRows.length > 0 };
}

async function onboardingTaskRows(
  db: Db,
  locale: Locale,
): Promise<[TaskRow, TaskRow] | null> {
  try {
    return await defaultOnboardingTasks(db, locale, Date.now());
  } catch (error) {
    if (error instanceof OnboardingAgentMissingError) return null;
    throw error;
  }
}

function taskSourceFromRow(row: TaskRow): TaskSourceContent {
  return TaskSourceContentSchema.parse({
    title: row.title,
    description: row.description ?? null,
    checklist: row.checklist ? JSON.parse(row.checklist) : null,
    ...(row.trigger && {
      trigger: JSON.parse(row.trigger),
      dueDate: row.dueDate ?? null,
      time: row.time ?? null,
      timezone: row.timezone ?? null,
      recurrence: row.recurrence ? JSON.parse(row.recurrence) : null,
    }),
  });
}

export async function getOnboardingTaskSource(
  db: Db,
  taskId: string,
  locale: Locale,
): Promise<TaskSourceContent | null> {
  const rows = await onboardingTaskRows(db, locale);
  // Match immutable IDs, even after users rename or reassign these tasks.
  const row = rows?.find((candidate) => candidate.id === taskId);
  return row ? taskSourceFromRow(row) : null;
}

async function readWorkLoopSource(db: Db, locale: Locale) {
  const rows = await onboardingTaskRows(db, locale);
  if (!rows) return null;
  const task = await taskService.getTask(db, rows[1].id!);
  if (!task) return null;
  return { task, source: taskSourceFromRow(rows[1]) };
}

export async function getWorkLoopStatus(
  db: Db,
  locale: Locale,
): Promise<BackofficeWorkLoopResponse> {
  const workLoop = await readWorkLoopSource(db, locale);
  if (!workLoop) return { status: "missing" };
  const { task, source } = workLoop;
  const current = Object.entries(source).every(([key, value]) =>
    isDeepStrictEqual(task[key as keyof typeof task] ?? null, value),
  );
  return { status: current ? "current" : "outdated" };
}

export async function syncWorkLoopTask(
  db: Db,
  locale: Locale,
): Promise<BackofficeWorkLoopResponse> {
  const workLoop = await readWorkLoopSource(db, locale);
  if (!workLoop) return { status: "missing" };
  await taskService.updateTask(db, workLoop.task.id, workLoop.source);
  return { status: "current" };
}
