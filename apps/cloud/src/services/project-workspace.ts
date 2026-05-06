/**
 * Project workspace service — DB operations for project_workspaces in
 * the per-user D1.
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

// biome-ignore lint/suspicious/noExplicitAny: see services/project.ts
type Db = any;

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
