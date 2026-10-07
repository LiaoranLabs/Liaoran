import {
  HOURLY_RECURRENCE,
  translate,
  type Locale,
  type TranslationKey,
} from "@liaoran/shared";
import { getTableColumns, sql } from "drizzle-orm";
import * as schema from "../db/schema/tenant";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import { workLoopTaskId } from "../lib/task-automation-mode";
import { listAgents } from "./agent";

import {
  runEntitySyncTransaction,
  type EntitySyncStatement,
  type TenantDb as Db,
} from "../db";

const GUIDE_STEP_KEYS = [
  "onboarding.task.guide.step1",
  "onboarding.task.guide.step2",
  "onboarding.task.guide.step3",
  "onboarding.task.guide.step4",
] as const satisfies readonly TranslationKey[];

const DEFAULT_WORK_LOOP_RECURRENCE = HOURLY_RECURRENCE;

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
      dueDate: new Date(now + 10 * 60 * 1000).toISOString(),
      recurrence: JSON.stringify(DEFAULT_WORK_LOOP_RECURRENCE),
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

const KEPT_ON_RESET = new Set(["tenantKey", "id", "createdAt"]);
const RESET_SET = Object.fromEntries(
  Object.entries(getTableColumns(schema.tasks))
    .filter(([key]) => !KEPT_ON_RESET.has(key))
    .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
);

function resetStatement(row: TaskRow): EntitySyncStatement {
  return {
    entity: "tasks",
    statement: (tx) =>
      tx
        .insert(schema.tasks)
        .values(row)
        .onConflictDoUpdate({
          target: [schema.tasks.tenantKey, schema.tasks.id],
          set: RESET_SET,
        })
        .returning({ id: schema.tasks.id }),
  };
}

export async function resetOnboardingTasks(
  db: Db,
  locale: Locale,
): Promise<void> {
  const now = Date.now();
  const updatedAt = new Date(now).toISOString();
  const [guide, duty] = await defaultOnboardingTasks(db, locale, now);
  await runEntitySyncTransaction(db, [
    resetStatement({ ...guide, updatedAt }),
    resetStatement({ ...duty, updatedAt }),
  ]);
}
