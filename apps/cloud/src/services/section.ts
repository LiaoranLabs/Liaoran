/**
 * Section service — DB operations for project sections in the per-user D1.
 *
 * Cloud rebuild port of apps/server/src/services/section.ts. Pure DB:
 * apps/server's workspace fs / broadcast / hook concerns are dropped here
 * (they belong to higher-level adapters when those phases land).
 */

import { and, asc, eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";

import type { UserDb as Db } from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

const toIntFlag = (v: boolean | null | undefined): number | null => {
  if (v === undefined) return null;
  if (v === null) return null;
  return v ? 1 : 0;
};

export interface CreateSectionParams {
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
}

export async function createSection(db: Db, params: CreateSectionParams) {
  const [row] = await db
    .insert(schema.sections)
    .values({
      id: crypto.randomUUID(),
      projectId: params.projectId,
      title: params.title,
      description: params.description ?? null,
      orderNum: params.orderNum ?? null,
    })
    .returning();
  return row;
}

export async function listSectionsForProject(db: Db, projectId: string) {
  return db
    .select()
    .from(schema.sections)
    .where(
      and(
        eq(schema.sections.projectId, projectId),
        isNull(schema.sections.deletedAt),
      ),
    )
    .orderBy(asc(schema.sections.orderNum), asc(schema.sections.createdAt));
}

export async function listAllSectionsForUser(db: Db) {
  return db
    .select()
    .from(schema.sections)
    .where(isNull(schema.sections.deletedAt))
    .orderBy(asc(schema.sections.orderNum), asc(schema.sections.createdAt));
}

export async function getSection(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.sections)
    .where(
      and(eq(schema.sections.id, id), isNull(schema.sections.deletedAt)),
    )
    .limit(1);
  return row ?? null;
}

export interface UpdateSectionParams {
  title?: string;
  description?: string | null;
  orderNum?: number | null;
  isCollapsed?: boolean | null;
}

export async function updateSection(
  db: Db,
  id: string,
  params: UpdateSectionParams,
) {
  const updates: Record<string, unknown> = { updatedAt: sqliteNow() };
  if (params.title !== undefined) updates.title = params.title;
  if (params.description !== undefined) updates.description = params.description;
  if (params.orderNum !== undefined) updates.orderNum = params.orderNum;
  if (params.isCollapsed !== undefined)
    updates.isCollapsed = toIntFlag(params.isCollapsed);
  const [row] = await db
    .update(schema.sections)
    .set(updates)
    .where(eq(schema.sections.id, id))
    .returning();
  return row ?? null;
}

export async function deleteSection(db: Db, id: string) {
  const now = sqliteNow();
  // Archive every task that lived in this section. Clearing sectionId
  // alone would dump them into Unsorted on the kanban — the user
  // explicitly deleted the section, they don't want its tasks
  // resurfacing as un-organized work. Set status="archived" +
  // archivedAt so they drop out of the active board entirely;
  // the user can still find them via Filters → Archived.
  await db
    .update(schema.tasks)
    .set({
      sectionId: null,
      status: "archived",
      archivedAt: now,
      updatedAt: now,
    })
    .where(eq(schema.tasks.sectionId, id));

  await db
    .update(schema.sections)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(schema.sections.id, id));
}
