/**
 * Cloudflare-resource teardown for hard-deleted projects + agents.
 *
 * D1 row deletion cascades via FK constraints (tasks, sections,
 * agent_tasks, etc.). The non-cascading bits live outside D1:
 *   - Per-agent_task LiaoranTaskAgent DOs hold workspace files in
 *     their own sqlite + R2 spill, plus Think session messages.
 *   - The project's shared R2 prefix (project_workspaces.path) holds
 *     the workspace files written by project-bound runs.
 *
 * These helpers walk those resources and wipe them BEFORE the route
 * fires the D1 delete — once the agent_task / project_workspaces rows
 * are gone we lose the agentTaskIds + workspace prefixes we need to
 * clean up.
 */

import { eq, inArray } from "drizzle-orm";
import { getAgentByName } from "agents";
import * as schema from "../db/user/schema";
import { log } from "./log";
import { purgeR2Prefix } from "./r2-purge";

import type { UserDb as Db } from "./user-db";

export type ArtifactsEnv = Pick<
  Env,
  "liaoran_artifacts" | "LiaoranTaskAgent" | "ProjectWorkspace"
>;

// Cap concurrent DO wipes per Worker invocation. CF Workers count each
// outbound RPC as a subrequest; on the paid plan the cap is 1000 per
// request, but a Promise.all over hundreds of in-flight stubs also
// spikes CPU at resolution time. Bounded batches smooth both. The
// total subrequest budget is unchanged — for very deep purges, the
// agent path below also incrementally deletes D1 rows so a retry
// resumes from where the previous request was cut off.
const WIPE_BATCH_SIZE = 50;

/**
 * Wipe one DO instance by agent_task id. Best-effort — a DO that's
 * never been hydrated for this id still produces a stub, and `wipe`
 * on an empty DO is a no-op. Errors are swallowed so one stuck DO
 * can't block the rest of the purge.
 */
async function wipeAgentTaskDO(
  env: ArtifactsEnv,
  agentTaskId: string,
): Promise<void> {
  try {
    const stub = await getAgentByName(env.LiaoranTaskAgent, agentTaskId);
    await stub.wipe();
  } catch (err) {
    log.warn("purge-artifacts", "wipe failed", {
      agentTaskId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Wipe a list of agent_task DOs in fixed-size parallel batches. Each
 * batch awaits before the next starts so concurrent fan-out stays
 * bounded; total work is unchanged. wipeAgentTaskDO already swallows
 * per-id failures, so a single stuck DO never aborts the run.
 */
async function wipeAgentTaskDOsInBatches(
  env: ArtifactsEnv,
  ids: readonly string[],
): Promise<void> {
  for (let i = 0; i < ids.length; i += WIPE_BATCH_SIZE) {
    const batch = ids.slice(i, i + WIPE_BATCH_SIZE);
    await Promise.all(batch.map((id) => wipeAgentTaskDO(env, id)));
  }
}

/**
 * Tear down a project's Cloudflare-side artifacts before the D1 row
 * is deleted: every agent_task DO attached to a task in this project
 * gets `wipe`d, and every project_workspaces.path R2 prefix gets
 * purged. Caller still has to db.delete the project row afterwards;
 * the FK cascade handles the rest of D1.
 */
export async function purgeProjectArtifacts(
  env: ArtifactsEnv,
  db: Db,
  projectId: string,
): Promise<void> {
  // 1) DO sqlite + per-task scratch R2 — fan out wipe over every
  //    agent_task whose target task lives in this project.
  const agentTaskRows = (await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .innerJoin(schema.tasks, eq(schema.agentTasks.taskId, schema.tasks.id))
    .where(eq(schema.tasks.projectId, projectId))) as Array<{ id: string }>;

  // D1 cleanup of the agent_tasks rows themselves rides the
  // tasks → projects FK cascade fired by the caller's project delete,
  // so chunking is purely about not flooding the Worker's subrequest
  // budget with a single Promise.all over hundreds of stubs.
  await wipeAgentTaskDOsInBatches(
    env,
    agentTaskRows.map((r) => r.id),
  );

  // 2) Per-project ProjectWorkspace DO — owns the shared sqlite index
  //    + R2 spill for the project. Wiping here clears its R2 prefix
  //    (`liaoran-projects/<projectId>/`) and its DO storage in one
  //    RPC. Best-effort: a single Promise.race-style failure is
  //    swallowed so step (3) can still run as a safety net.
  try {
    const stub = await getAgentByName(env.ProjectWorkspace, projectId);
    await stub.wipe();
  } catch (err) {
    log.warn("purge-artifacts", "project workspace wipe failed", {
      projectId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 3) Legacy / defense-in-depth — projects created before
  //    ProjectWorkspace DO landed wrote `path` into project_workspaces
  //    and the agent bound a transient Workspace there. Step (2)
  //    covers the modern layout; this loop catches stragglers and any
  //    custom workspacePath the API allowed.
  const wsRows = (await db
    .select({ path: schema.projectWorkspaces.path })
    .from(schema.projectWorkspaces)
    .where(eq(schema.projectWorkspaces.projectId, projectId))) as Array<{
    path: string;
  }>;

  await Promise.all(
    wsRows.map(async (w) => {
      try {
        await purgeR2Prefix(env.liaoran_artifacts, `${w.path}/`);
      } catch (err) {
        log.warn("purge-artifacts", "R2 purge failed", {
          path: w.path,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }),
  );
}

/**
 * Tear down everything an agent leaves behind before the agents row is
 * deleted:
 *   1) every agent_task DO this agent ever ran (including agent-chat
 *      sessions, which have no taskId) gets `wipe`d;
 *   2) the agent_tasks rows themselves are deleted from D1 — there's
 *      no FK from agent_tasks.agent_id to agents.id, so without this
 *      they'd survive as orphans pointing at a vanished agent.
 *
 * We don't touch the project R2 prefix — that's shared across agents
 * and stays with the project. Comments and notifications soft-
 * referencing the agent_task ids are left in place; they snapshot
 * what happened and outlive the run history.
 *
 * Loop pattern: SELECT a bounded batch → wipe its DOs → DELETE that
 * batch's rows → repeat until empty. Each iteration commits forward
 * progress, so a Worker request that runs out of CPU / subrequest
 * budget mid-purge can be retried and resume on the rows that haven't
 * been deleted yet. wipe is idempotent, so a wipe that succeeded
 * before the DELETE landed is harmless on retry. Stragglers from a
 * failed wipe here are caught by the DO's SDK-scheduled safety net
 * (weekly heartbeat detects the orphaned agent_task row and queues a
 * 7-day one-shot wipe), so worst-case cleanup latency is ~14 days
 * without manual intervention.
 */
export async function purgeAgentArtifacts(
  env: ArtifactsEnv,
  db: Db,
  agentId: string,
): Promise<void> {
  while (true) {
    const batch = (await db
      .select({ id: schema.agentTasks.id })
      .from(schema.agentTasks)
      .where(eq(schema.agentTasks.agentId, agentId))
      .limit(WIPE_BATCH_SIZE)) as Array<{ id: string }>;
    if (batch.length === 0) return;

    const ids = batch.map((r) => r.id);
    await wipeAgentTaskDOsInBatches(env, ids);
    await db
      .delete(schema.agentTasks)
      .where(inArray(schema.agentTasks.id, ids));

    if (batch.length < WIPE_BATCH_SIZE) return;
  }
}
