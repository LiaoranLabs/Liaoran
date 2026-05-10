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

import { eq } from "drizzle-orm";
import { getAgentByName } from "agents";
import * as schema from "../db/user/schema";
import { log } from "./log";
import { purgeR2Prefix } from "./r2-purge";

import type { UserDb as Db } from "./user-db";

export type ArtifactsEnv = Pick<Env, "liaoran_artifacts" | "LiaoranTaskAgent">;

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

  await Promise.all(agentTaskRows.map((r) => wipeAgentTaskDO(env, r.id)));

  // 2) Shared project R2 prefix(es) — every workspace row attached to
  //    the project. `path` is opaque text but is gated to safe R2
  //    prefix shape on write (see @liaoran/shared.R2WorkspacePrefix);
  //    the agent's beforeTurn already silently falls back when path
  //    looks like a legacy filesystem string, so purging unsafe
  //    paths would never hit anything in R2 anyway.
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
 * Order matters: SELECT → wipe DOs → DELETE rows. If the rows were
 * deleted first the wipe would have no index to fan out over; doing
 * the DELETE last means a wipe failure leaves the D1 row gone but
 * the DO's own alarm GC catches it within GC_TTL_MS (alarm() sees
 * no agent_task row and self-wipes).
 */
export async function purgeAgentArtifacts(
  env: ArtifactsEnv,
  db: Db,
  agentId: string,
): Promise<void> {
  const agentTaskRows = (await db
    .select({ id: schema.agentTasks.id })
    .from(schema.agentTasks)
    .where(eq(schema.agentTasks.agentId, agentId))) as Array<{ id: string }>;

  await Promise.all(agentTaskRows.map((r) => wipeAgentTaskDO(env, r.id)));

  await db
    .delete(schema.agentTasks)
    .where(eq(schema.agentTasks.agentId, agentId));
}
