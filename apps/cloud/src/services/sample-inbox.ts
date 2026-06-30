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

import { buildClientSyncOp, type SqlParam } from "@liaoran/shared";
import { eq, inArray } from "drizzle-orm";
import * as schema from "../db/user/schema";

import type { UserData } from "../user-data";
import { submitUserOp } from "../lib/user-data";
import type { UserDb as Db } from "../lib/user-db";

/** Internal marker label. Global (projectId=null), kind="label". */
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

async function submitSampleInboxSqlOp(
  userData: DurableObjectNamespace<UserData>,
  userId: string,
  statements: Array<{ sql: string; params: SqlParam[] }>,
): Promise<void> {
  await submitUserOp(userData, userId, await buildClientSyncOp({
    opId: crypto.randomUUID(),
    clientId: "cloud",
    entity: "sql",
    entityId: "user-db",
    kind: "exec",
    payload: { statements },
    createdAt: new Date().toISOString(),
  }));
}

/**
 * Seed the canonical 5 sample inbox items. Idempotent: if any sample
 * tasks already exist for this user's UserData SQLite store,
 * returns the existing ids without creating duplicates.
 */
export async function seedSampleInbox(
  db: Db,
  userData: DurableObjectNamespace<UserData>,
  userId: string,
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
  const statements: Array<{ sql: string; params: SqlParam[] }> = [
    {
      sql: "INSERT INTO labels (name, project_id, kind, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(name) DO NOTHING",
      params: [
        SAMPLE_LABEL,
        null,
        "label",
        "#64748b",
        labelTimestamp,
        labelTimestamp,
      ],
    },
  ];
  for (let i = 0; i < SAMPLE_ITEMS.length; i++) {
    const item = SAMPLE_ITEMS[i]!;
    const number = i + 1;
    const createdAt = new Date(baseMs - i * 1000).toISOString();
    const id = crypto.randomUUID();
    statements.push({
      sql: "INSERT INTO tasks (id, title, description, status, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [
        id,
        `${number}. ${item.title}`,
        item.description,
        "inbox",
        "user",
        createdAt,
        createdAt,
      ],
    });
    newIds.push(id);
    statements.push({
      sql: "INSERT INTO task_labels (task_id, label_name) VALUES (?, ?) ON CONFLICT(task_id, label_name) DO NOTHING",
      params: [id, SAMPLE_LABEL],
    });
  }
  await submitSampleInboxSqlOp(userData, userId, statements);
  return { created: true, taskIds: newIds };
}

/**
 * Soft-delete every task carrying the "sample" label. Returns the
 * count of hidden rows. The label itself stays so a future seed call
 * doesn't have to recreate it.
 */
export async function clearSampleInbox(
  db: Db,
  userData: DurableObjectNamespace<UserData>,
  userId: string,
): Promise<{ deleted: number }> {
  const taskIds = await listSampleTaskIds(db);
  if (taskIds.length === 0) return { deleted: 0 };

  const placeholders = taskIds.map(() => "?").join(", ");
  const now = new Date().toISOString();
  await submitSampleInboxSqlOp(userData, userId, [
    {
      sql: `DELETE FROM task_labels WHERE label_name = ? AND task_id IN (${placeholders})`,
      params: [SAMPLE_LABEL, ...taskIds],
    },
    {
      sql: `UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id IN (${placeholders})`,
      params: [now, now, ...taskIds],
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
