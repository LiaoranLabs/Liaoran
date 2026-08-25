/**
 * Onboarding task seeder.
 *
 * Runs at signup (provisionUser) so a brand-new account opens on two
 * real tasks — nothing here is demo data to clear later:
 *
 *   - A guide task whose checklist walks the core loop: brain-dump a
 *     few real captures, inspect Liaoran's recurring work loop, then
 *     confirm its changes in To review. Completing the checklist IS
 *     completing onboarding; the task is marked done like any other.
 *   - The work loop (triage new captures, protect the user's time, and
 *     do useful legwork): an ordinary hourly recurring task assigned
 *     to the default agent and active in Next. Its description is the
 *     editable rulebook. The first due is minutes out so the first run
 *     happens while the user is still looking; later runs advance to
 *     the next hourly occurrence.
 *
 * Content lives in the shared locale dictionaries (onboarding.task.*),
 * seeded in the signup request's preferred language. The user-facing
 * copy deliberately describes what Liaoran does — assigned tasks get
 * done, recurring tasks keep a schedule — without naming a role.
 */

import {
  HOURLY_RECURRENCE,
  translate,
  type Locale,
  type TranslationKey,
} from "@liaoran/shared";
import * as schema from "../db/user/schema";
import { responseLanguageMarker } from "../lib/agent-language";
import { deriveStableEntityId } from "../lib/stable-entity-id";
import {
  TASK_ASSISTANT_MODE_MARKER,
  workLoopTaskId,
} from "../lib/task-automation-mode";
import { listAgents } from "./agent";

import {
  runEntitySyncTransaction,
  type UserDb as Db,
} from "../lib/user-db";

const GUIDE_STEP_KEYS = [
  "onboarding.task.guide.step1",
  "onboarding.task.guide.step2",
  "onboarding.task.guide.step3",
  "onboarding.task.guide.step4",
] as const satisfies readonly TranslationKey[];

const DEFAULT_WORK_LOOP_RECURRENCE = HOURLY_RECURRENCE;

/**
 * Seed the two onboarding tasks (guide + recurring work loop). Only a
 * never-used store gets them: any existing task row — soft-deleted
 * included — means this is not a fresh account, so a provision retry
 * or an admin re-provision never injects tasks into real data.
 */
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

  // Stable business IDs make concurrent sign-in retries converge on the
  // same two rows. The empty-store check protects existing accounts;
  // onConflictDoNothing below closes the race between that check and insert.
  const [guideId, dutyId, ...checklistIds] = await Promise.all([
    deriveStableEntityId("onboarding-guide", defaultAgent.id),
    // The shared helper owns the seed — isQuietTaskAssistant's identity
    // fallback matches this row by the same derivation.
    workLoopTaskId(defaultAgent.id),
    ...GUIDE_STEP_KEYS.map((_, index) =>
      deriveStableEntityId(
        "onboarding-guide-step",
        defaultAgent.id,
        String(index),
      ),
    ),
  ]);
  // The guide's step copy names the duty task; fill the placeholder
  // from the same key the duty row uses so they cannot drift apart.
  const checklist = GUIDE_STEP_KEYS.map((key, index) => ({
    id: checklistIds[index]!,
    title: t(key).replaceAll("{dutyTitle}", dutyTitle),
    isCompleted: false,
  }));

  // Stamp the guide one second newer so it sorts above wherever
  // created-desc applies.
  const baseMs = Date.now();
  const guideCreatedAt = new Date(baseMs).toISOString();
  const dutyCreatedAt = new Date(baseMs - 1000).toISOString();
  const dutyDue = new Date(baseMs + 10 * 60 * 1000);

  const [createdRows] = await runEntitySyncTransaction(db, [
    {
      entity: "tasks",
      statement: db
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
