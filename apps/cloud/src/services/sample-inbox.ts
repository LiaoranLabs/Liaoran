/**
 * Sample inbox seeder for the onboarding walkthrough.
 *
 * The 5 sample items double as a literal onboarding checklist: each is
 * a concrete action the new user can take to learn the core loop.
 * Order walks them through it:
 *   1. Clarify — Liaoran is auto-bound to the deploy's AI_PROVIDER, so
 *      the first interesting action is hitting Clarify.
 *   2. Review — accept Liaoran's proposals in the To-review queue.
 *   3. Terminal — open the agent terminal to watch transcript +
 *      workspace files (the new Workspace tab).
 *   4. Shortcuts — Ctrl+I inbox / Ctrl+S search.
 *   5. Specialists (optional) — add a Full-Stack / QA agent when the
 *      user wants to dispatch real work.
 *
 * Tagged with a global "sample" label so the user can clear them in
 * one click after the walkthrough.
 */

import { eq, inArray } from "drizzle-orm";
import * as schema from "../db/user/schema";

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
    title: "Click **Clarify inbox** above — Liaoran is already wired up",
    description:
      "Your Liaoran agent is bound to this deploy's default AI provider, so you don't have to configure anything first. Hit **Clarify inbox** and Liaoran will read each item in this inbox and propose a status, project, context, and due date. You stay in control — you accept or edit each proposal in the next step.",
  },
  {
    title:
      "Open [To review](/filters?filter=to-review) to accept Liaoran's proposals",
    description:
      "After Liaoran finishes, every touched task lands in the [To review](/filters?filter=to-review) queue. Press **Enter** on a row to accept Liaoran's classification, **E** to open and edit, or click **Open agent terminal** to see what Liaoran did.",
  },
  {
    title: "Open the agent terminal and check the **Workspace** tab",
    description:
      "On any task with an agent run, click **Open agent terminal**. The **Transcript** tab streams Liaoran's reasoning live. The **Workspace** tab shows the files the agent is reading/writing — either the project workspace it's bound to, or its own per-task scratch.",
  },
  {
    title: "Get fluent with **Ctrl+I** (inbox) and **Ctrl+S** (search)",
    description:
      "Two shortcuts move you around without the mouse: **Ctrl+I** (Cmd+I on macOS) jumps straight to your inbox from anywhere, and **Ctrl+S** opens search across tasks, projects, and pages. Try both now.",
  },
  {
    title:
      "Optional: add a specialist agent in [Settings → Agents](/settings) (Full-Stack Developer, QA Engineer)",
    description:
      "Liaoran handles triage and routing. For real coding/QA/planning work, add a specialist agent: open [Settings → Agents](/settings), click **Add agent**, pick a persona (Full-Stack Developer, QA Engineer, Project Manager, …), and assign tasks to it. Skip this until you actually have work to delegate.",
  },
];

async function ensureSampleLabel(db: Db): Promise<void> {
  await db
    .insert(schema.labels)
    .values({
      name: SAMPLE_LABEL,
      projectId: null,
      kind: "label",
      color: "#64748b",
    })
    .onConflictDoNothing();
}

async function listSampleTaskIds(db: Db): Promise<string[]> {
  const rows = await db
    .select({ taskId: schema.taskLabels.taskId })
    .from(schema.taskLabels)
    .where(eq(schema.taskLabels.labelName, SAMPLE_LABEL));
  return rows.map((r: { taskId: string }) => r.taskId);
}

/**
 * Seed the canonical 5 sample inbox items. Idempotent: if any sample
 * tasks already exist for this user (per-user-D1, so single-user-per-DB),
 * returns the existing ids without creating duplicates.
 */
export async function seedSampleInbox(
  db: Db,
): Promise<{ created: boolean; taskIds: string[] }> {
  await ensureSampleLabel(db);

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
  const newIds: string[] = [];
  for (let i = 0; i < SAMPLE_ITEMS.length; i++) {
    const item = SAMPLE_ITEMS[i]!;
    const number = i + 1;
    const createdAt = new Date(baseMs - i * 1000).toISOString();
    const id = crypto.randomUUID();
    await db.insert(schema.tasks).values({
      id,
      title: `${number}. ${item.title}`,
      description: item.description,
      status: "inbox",
      kind: "user",
      createdAt,
      updatedAt: createdAt,
    });
    newIds.push(id);
    await db
      .insert(schema.taskLabels)
      .values({ taskId: id, labelName: SAMPLE_LABEL })
      .onConflictDoNothing();
  }
  return { created: true, taskIds: newIds };
}

/**
 * Hard-delete every task carrying the "sample" label. Returns the
 * count of removed rows. The label itself stays so a future seed call
 * doesn't have to recreate it.
 */
export async function clearSampleInbox(
  db: Db,
): Promise<{ deleted: number }> {
  const taskIds = await listSampleTaskIds(db);
  if (taskIds.length === 0) return { deleted: 0 };

  // task_labels rows go via FK ON DELETE CASCADE.
  await db.delete(schema.tasks).where(inArray(schema.tasks.id, taskIds));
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
