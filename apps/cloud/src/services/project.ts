/**
 * Project service — DB operations for projects in UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/project.ts. Single-user
 * model is preserved (every project in a user's store belongs to that user).
 *
 * Differences from the legacy version:
 *   - `db: Db` is the first arg on every exported function. Callers pass
 *     the authenticated user's UserData drizzle client.
 *   - The legacy `users` table is gone in the per-user DB; humans live
 *     in the control plane DB and bots live in `agents`.
 *   - Filesystem workspace materialization is dropped — `path` in
 *     project_workspaces is now an opaque cloud-side identifier.
 *   - WS broadcasts are a route-level concern in the cloud rebuild
 *     (broadcastToUser). Service stays pure DB.
 */

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";
import type { UserDb as Db } from "../lib/user-db";

// ── Projects ─────────────────────────────────────────────

export async function listUserProjects(
  db: Db,
  options: { includeArchived?: boolean } = {},
) {
  // Single-user-per-database: all projects belong to the single user.
  // Order by user-chosen orderNum (NULLS LAST), createdAt as the
  // tiebreaker so newly-created rows without an explicit order land
  // after the explicitly-ordered ones in creation order.
  let rows = (await db
    .select()
    .from(schema.projects)
    .where(isNull(schema.projects.deletedAt))
    .orderBy(
      sql`${schema.projects.orderNum} IS NULL`,
      asc(schema.projects.orderNum),
      asc(schema.projects.createdAt),
    )) as Array<typeof schema.projects.$inferSelect>;
  if (!options.includeArchived) {
    rows = rows.filter((r) => r.archivedAt == null);
  }
  return rows.map((p) => ({ ...p, role: "admin" as const }));
}

export async function getProjectById(db: Db, projectId: string) {
  const [project] = (await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), isNull(schema.projects.deletedAt)))
    .limit(1)) as Array<typeof schema.projects.$inferSelect>;
  return project ?? null;
}

export async function getProject(db: Db, projectId: string) {
  // Single-user-per-database: no membership check needed.
  const project = await getProjectById(db, projectId);
  if (!project) return null;
  return { ...project, role: "admin" as const };
}

export async function getProjectPmAgentId(
  db: Db,
  projectId: string,
): Promise<string | null> {
  const [project] = (await db
    .select({ pmAgentId: schema.projects.pmAgentId })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))) as Array<{
    pmAgentId: string | null;
  }>;
  return project?.pmAgentId ?? null;
}
