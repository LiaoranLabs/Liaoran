/**
 * Project workspace service — DB operations for project_workspaces in
 * UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/workspace.ts. The
 * cloud-first model stores `path` as an opaque text identifier (git
 * remote URL, R2 prefix, etc.) — there is NO filesystem materialization
 * here. The local-first server's mkdir / path.resolve / open-dir hooks
 * intentionally do not port. This service just CRUDs the row.
 *
 * Named project-workspace.ts (not workspace.ts) because services/workspace.ts
 * is reserved for Phase 3's R2 tarball workspace storage.
 */

import { and, eq } from "drizzle-orm";
import * as schema from "../db/user/schema";

import { projectDirFor } from "../agent/workspace-paths";
import type { UserDb as Db } from "../lib/user-db";

/**
 * THE way to get a project's workspace directory — never null. The
 * deterministic `/projects/<projectId>` (projectDirFor) is the answer
 * for every project; a legacy default project_workspaces row, where
 * one exists, overrides it (rows have no creation path in the current
 * product — only pre-rebuild data has them). Callers can rely on the
 * result unconditionally; the agent run ensures the dir exists.
 */
export async function resolveProjectDir(
  db: Db,
  projectId: string,
): Promise<string> {
  const ws = await getDefaultWorkspace(db, projectId).catch(() => null);
  const legacy = ws?.path?.trim().replace(/\/+$/, "");
  return legacy || projectDirFor(projectId);
}

export async function getDefaultWorkspace(db: Db, projectId: string) {
  const [ws] = await db
    .select()
    .from(schema.projectWorkspaces)
    .where(
      and(
        eq(schema.projectWorkspaces.projectId, projectId),
        eq(schema.projectWorkspaces.isDefault, 1),
      ),
    )
    .limit(1);
  return ws ?? null;
}

export async function getFirstWorkspace(db: Db, projectId: string) {
  const [ws] = await db
    .select()
    .from(schema.projectWorkspaces)
    .where(eq(schema.projectWorkspaces.projectId, projectId))
    .limit(1);
  return ws ?? null;
}

export async function getWorkspace(db: Db, workspaceId: string) {
  const [ws] = await db
    .select()
    .from(schema.projectWorkspaces)
    .where(eq(schema.projectWorkspaces.id, workspaceId))
    .limit(1);
  return ws ?? null;
}

export async function listWorkspaces(db: Db, projectId: string) {
  return db
    .select()
    .from(schema.projectWorkspaces)
    .where(eq(schema.projectWorkspaces.projectId, projectId))
    .orderBy(schema.projectWorkspaces.createdAt);
}

export async function clearDefaultWorkspaces(db: Db, projectId: string) {
  await db
    .update(schema.projectWorkspaces)
    .set({ isDefault: 0 })
    .where(eq(schema.projectWorkspaces.projectId, projectId));
}

export interface CreateWorkspaceInput {
  projectId: string;
  name: string;
  path: string;
  isDefault: number;
}

export async function createWorkspace(db: Db, input: CreateWorkspaceInput) {
  const [workspace] = await db
    .insert(schema.projectWorkspaces)
    .values(input)
    .returning();
  return workspace ?? null;
}

export async function updateWorkspace(
  db: Db,
  workspaceId: string,
  updates: Record<string, unknown>,
) {
  const [updated] = await db
    .update(schema.projectWorkspaces)
    .set(updates)
    .where(eq(schema.projectWorkspaces.id, workspaceId))
    .returning();
  return updated ?? null;
}

export async function deleteWorkspace(db: Db, workspaceId: string) {
  await db
    .delete(schema.projectWorkspaces)
    .where(eq(schema.projectWorkspaces.id, workspaceId));
}
