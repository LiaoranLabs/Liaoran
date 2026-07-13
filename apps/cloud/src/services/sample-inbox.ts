/**
 * Sample inbox seeder for the onboarding walkthrough.
 *
 * The 5 sample items double as a literal onboarding checklist: each is
 * a concrete action the new user can take to learn the core loop.
 * Order walks them through it:
 *   1. Capture a real, rough inbox item.
 *   2. Clarify the inbox with Liaoran.
 *   3. Review Liaoran's proposed changes in To review.
 *   4. Organize bigger work with projects and project sections.
 *   5. Search/filter synced local data, then clear the samples.
 *
 * Tagged with a global "sample" label so the user can clear them in
 * one click after the walkthrough.
 */

import { and, eq, inArray } from "drizzle-orm";
import * as schema from "../db/user/schema";

import type { UserData } from "../user-data";
import {
  runEntitySyncTransaction,
  type UserDb as Db,
} from "../lib/user-db";

/** Internal marker label, kind="label". */
const SAMPLE_LABEL = "sample";

interface SampleItem {
  title: string;
  description: string;
}

// Markdown links in titles route through react-router for in-app paths
// (see InlineMarkdown's <a> override). External URLs would open in a new
// tab via target=_blank.
const SAMPLE_ITEMS: ReadonlyArray<SampleItem> = [
  {
    title: "Capture one real item before you organize anything",
    description:
      "Use the capture box at the top of Inbox for a rough thought, like \"renew passport Friday @errands\" or \"ask Alex about launch notes\". The task should appear immediately here; syncing to your other web/mobile sessions happens in the background.",
  },
  {
    title: "Run **Clarify inbox** after your inbox has a few rough items",
    description:
      "Click **Clarify inbox** from Inbox. Liaoran reads inbox tasks and suggests status, project, section, context, and dates. It records those changes for review instead of silently reorganizing everything.",
  },
  {
    title:
      "Review Liaoran's changes in [To review](/filters?filter=to-review)",
    description:
      "Open [To review](/filters?filter=to-review) from Filters or the sidebar badge. Accept rows that look right, or open task detail to adjust the project, section, due date, context, or notes before marking the task reviewed.",
  },
  {
    title: "Create a project, then split it with sections",
    description:
      "Use [Projects](/projects) for work that takes more than one step. After selecting a project, add sections such as Backlog, Doing, and Waiting; section filters stay scoped to the selected project.",
  },
  {
    title: "Search, check sync, then clear these samples",
    description:
      "Search matches title, project, section, context, and label. After trying filters on web or mobile, click **Clear sample** on Inbox; only rows tagged sample are removed, so your own captured tasks stay.",
  },
];

async function listSampleTaskIds(db: Db): Promise<string[]> {
  const rows = await db
    .select({ taskId: schema.taskLabels.taskId })
    .from(schema.taskLabels)
    .where(eq(schema.taskLabels.labelName, SAMPLE_LABEL));
  return rows.map((r: { taskId: string }) => r.taskId);
}

/**
 * Seed the canonical 5 sample inbox items. Idempotent: if any sample
 * tasks already exist for this user's UserData SQLite store,
 * returns the existing ids without creating duplicates.
 */
export async function seedSampleInbox(
  db: Db,
  _userData: DurableObjectNamespace<UserData>,
  _userId: string,
): Promise<{ created: boolean; taskIds: string[] }> {
  const existing = await listSampleTaskIds(db);
  if (existing.length > 0) {
    return { created: false, taskIds: existing };
  }

  // Inbox sorts created-desc, and SQLite's default `datetime('now')` only
  // has second resolution — five inserts in the same second collide and
  // the tie-breaker (id.localeCompare) shuffles them randomly. Stamp each
  // row with an explicit, monotonically-decreasing createdAt so item #1
  // is newest and lands at the top in 1→5 order.
  const baseMs = Date.now();
  const labelTimestamp = new Date(baseMs).toISOString();
  const newIds: string[] = [];
  const taskRows: Array<typeof schema.tasks.$inferInsert> = [];
  for (let i = 0; i < SAMPLE_ITEMS.length; i++) {
    const item = SAMPLE_ITEMS[i]!;
    const number = i + 1;
    const createdAt = new Date(baseMs - i * 1000).toISOString();
    const id = crypto.randomUUID();
    taskRows.push({
      id,
      title: `${number}. ${item.title}`,
      description: item.description,
      status: "inbox",
      kind: "user",
      createdAt,
      updatedAt: createdAt,
    });
    newIds.push(id);
  }
  await runEntitySyncTransaction(db, [
    {
      entity: "labels",
      statement: db
        .insert(schema.labels)
        .values({
          name: SAMPLE_LABEL,
          kind: "label",
          color: "#64748b",
          createdAt: labelTimestamp,
          updatedAt: labelTimestamp,
        })
        .onConflictDoNothing()
        .returning({ name: schema.labels.name }),
    },
    {
      entity: "tasks",
      statement: db
        .insert(schema.tasks)
        .values(taskRows)
        .returning({ id: schema.tasks.id }),
    },
    {
      entity: "task_labels",
      statement: db
        .insert(schema.taskLabels)
        .values(newIds.map((taskId) => ({ taskId, labelName: SAMPLE_LABEL })))
        .onConflictDoNothing()
        .returning({
          taskId: schema.taskLabels.taskId,
          labelName: schema.taskLabels.labelName,
        }),
    },
  ]);
  return { created: true, taskIds: newIds };
}

/**
 * Soft-delete every task carrying the "sample" label. Returns the
 * count of hidden rows. The label itself stays so a future seed call
 * doesn't have to recreate it.
 */
export async function clearSampleInbox(
  db: Db,
  _userData: DurableObjectNamespace<UserData>,
  _userId: string,
): Promise<{ deleted: number }> {
  const taskIds = await listSampleTaskIds(db);
  if (taskIds.length === 0) return { deleted: 0 };

  const now = new Date().toISOString();
  await runEntitySyncTransaction(db, [
    {
      entity: "task_labels",
      statement: db
        .delete(schema.taskLabels)
        .where(
          and(
            eq(schema.taskLabels.labelName, SAMPLE_LABEL),
            inArray(schema.taskLabels.taskId, taskIds),
          ),
        )
        .returning({
          taskId: schema.taskLabels.taskId,
          labelName: schema.taskLabels.labelName,
        }),
    },
    {
      entity: "tasks",
      statement: db
        .update(schema.tasks)
        .set({ deletedAt: now, updatedAt: now })
        .where(inArray(schema.tasks.id, taskIds))
        .returning({ id: schema.tasks.id }),
    },
  ]);
  return { deleted: taskIds.length };
}

/** Whether any sample tasks currently exist. Drives the "Clear sample"
 *  affordance visibility on the inbox page. */
export async function hasSampleTasks(db: Db): Promise<boolean> {
  const rows = await db
    .select({ taskId: schema.taskLabels.taskId })
    .from(schema.taskLabels)
    .where(eq(schema.taskLabels.labelName, SAMPLE_LABEL))
    .limit(1);
  return rows.length > 0;
}
