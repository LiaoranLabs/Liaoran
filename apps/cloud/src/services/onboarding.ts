import {
  HOURLY_RECURRENCE,
  translate,
  type Locale,
  type TranslationKey,
} from "@liaoran/shared";
import * as schema from "../db/schema/tenant";
import { responseLanguageMarker } from "../lib/agent-language";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import {
  TASK_ASSISTANT_MODE_MARKER,
  workLoopTaskId,
} from "../lib/task-automation-mode";
import { listAgents } from "./agent";

import { runEntitySyncTransaction, type TenantDb as Db } from "../db";

const GUIDE_STEP_KEYS = [
  "onboarding.task.guide.step1",
  "onboarding.task.guide.step2",
  "onboarding.task.guide.step3",
  "onboarding.task.guide.step4",
] as const satisfies readonly TranslationKey[];

const DEFAULT_WORK_LOOP_RECURRENCE = HOURLY_RECURRENCE;

export async function seedOnboardingTasks(
  db: Db,
  locale: Locale,
): Promise<{ created: boolean }> {
  const [existingTask] = await db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .limit(1);
  if (existingTask) return { created: false };

  const t = (key: TranslationKey) => translate(locale, key);
  const dutyTitle = t("onboarding.task.duty.title");
  const dutyDescription = `${t("onboarding.task.duty.description")}\n\n${responseLanguageMarker(locale)}\n${TASK_ASSISTANT_MODE_MARKER}`;
  const [defaultAgent] = await listAgents(db, { persona: "liaoran" });
  if (!defaultAgent) {
    throw new Error("Cannot seed onboarding without the default Liaoran agent");
  }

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

  const baseMs = Date.now();
  const guideCreatedAt = new Date(baseMs).toISOString();
  const dutyCreatedAt = new Date(baseMs - 1000).toISOString();
  const dutyDue = new Date(baseMs + 10 * 60 * 1000);

  const [createdRows] = await runEntitySyncTransaction(db, [
    {
      entity: "tasks",
      statement: (tx) =>
        tx
          .insert(schema.tasks)
          .values([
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
              description: dutyDescription,
              status: "next",
              kind: "user",
              assigneeId: defaultAgent.id,
              dueDate: dutyDue.toISOString(),
              recurrence: JSON.stringify(DEFAULT_WORK_LOOP_RECURRENCE),
              createdAt: dutyCreatedAt,
              updatedAt: dutyCreatedAt,
            },
          ])
          .onConflictDoNothing()
          .returning({ id: schema.tasks.id }),
    },
  ]);
  return { created: createdRows.length > 0 };
}
