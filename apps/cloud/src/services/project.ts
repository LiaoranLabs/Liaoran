import { and, asc, eq, isNull, sql } from "drizzle-orm";
import * as schema from "../db/user/schema";
import type { UserDb as Db } from "../lib/user-db";

export async function listUserProjects(
  db: Db,
  options: { includeArchived?: boolean } = {},
) {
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
    .where(
      and(eq(schema.projects.id, projectId), isNull(schema.projects.deletedAt)),
    )
    .limit(1)) as Array<typeof schema.projects.$inferSelect>;
  return project ?? null;
}

export async function getProject(db: Db, projectId: string) {
  const project = await getProjectById(db, projectId);
  if (!project) return null;
  return { ...project, role: "admin" as const };
}
