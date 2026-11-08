import { and, eq } from "drizzle-orm";
import * as schema from "../db/schema/tenant";

import { projectDirFor } from "../agent/workspace-paths";
import { normalizeWorkspacePath } from "../lib/workspace-upload-path";
import type { TenantDb as Db } from "../db";

export async function resolveProjectDir(
  db: Db,
  projectId: string,
): Promise<string> {
  const ws = await getDefaultWorkspace(db, projectId).catch(() => null);
  const legacy = ws?.path?.trim().replace(/\/+$/, "");
  return legacy ? normalizeWorkspacePath(legacy) : projectDirFor(projectId);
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
