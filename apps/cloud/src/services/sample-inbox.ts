/**
 * Sample inbox seeder for the W2 onboarding walkthrough.
 *
 * The 5 sample items double as a literal onboarding checklist: each is a
 * task the new user actually needs to do to get Liaoran working. Reading
 * order walks them through the core loop:
 *   1. Set up an AI provider (so Liaoran can run at all)
 *   2. Learn the keyboard shortcuts (Ctrl+I inbox, Ctrl+S search)
 *   3. Clarify (Process inbox button)
 *   4. Review (the to-review filter)
 *   5. Delegate (specialist agents)
 *
 * Tagged with a global "sample" label so the user can clear them in one
 * click after the walkthrough.
 *
 * Cloud rebuild port of apps/server/src/services/sample-inbox.ts.
 * Differences: per-user-D1 takes `db` as a function arg; randomUUID
 * comes from the global crypto namespace.
 */

import { eq, inArray } from "drizzle-orm";
import * as schema from "../db/user/schema";

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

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
    title: "Set up your AI provider in [Settings → Agents](/settings)",
    description:
      "Liaoran needs a provider (OpenRouter, OpenAI, Anthropic, Ollama, etc) and a model bound to it before it can run. Open [Settings](/settings), find the Agents section, click your Liaoran agent, and connect a provider + model.",
  },
  {
    title: "Get fluent with Ctrl+I (inbox) and Ctrl+S (search)",
    description:
      "Two shortcuts move you around without the mouse: **Ctrl+I** (Cmd+I on macOS) jumps straight to your inbox from anywhere, and **Ctrl+S** opens search across tasks, projects, and pages. Try both now.",
  },
  {
    title: "Click Clarify above to watch Liaoran classify these items",
    description:
      "This is the wedge: Liaoran reads each inbox item and proposes a status, project, context, and due date. You stay in control — you review and accept (or edit) what Liaoran suggests.",
  },
  {
    title: "Open [To review](/filters?filter=to-review) to accept Liaoran's proposals",
    description:
      "After Liaoran finishes, every touched task lands in the [To review](/filters?filter=to-review) queue. Press Enter on a row to accept Liaoran's classification, E to open the task and edit, or click Open agent terminal to see what it did.",
  },
  {
    title: "Assign one task to a specialist agent (Full-Stack Developer, QA Engineer)",
    description:
      "Liaoran clarifies and routes. The actual work is done by specialist agents you can also configure: Full-Stack Developer for code, QA Engineer for review, Project Manager for planning. Open any task → Assign to → pick a specialist.",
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
