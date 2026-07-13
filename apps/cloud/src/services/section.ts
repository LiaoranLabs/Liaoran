/**
 * Section service — DB operations for project sections in UserData SQLite.
 *
 * Cloud rebuild port of apps/server/src/services/section.ts. Pure DB:
 * apps/server's workspace fs / broadcast / hook concerns are dropped here
 * (they belong to higher-level adapters when those phases land).
 */

import { and, asc, eq, isNull } from "drizzle-orm";
import * as schema from "../db/user/schema";

import {
  runEntitySyncTransaction,
  runEntityWrite,
  type UserDb as Db,
} from "../lib/user-db";

const sqliteNow = () => new Date().toISOString();

const toIntFlag = (v: boolean | null | undefined): number | null => {
  if (v === undefined) return null;
  if (v === null) return null;
  return v ? 1 : 0;
};

export interface CreateSectionParams {
  id?: string;
  projectId: string;
  title: string;
  description?: string | null;
  orderNum?: number;
}

export async function createSection(db: Db, params: CreateSectionParams) {
  const [row] = await runEntityWrite(db, {
    entity: "sections",
    statement: db
      .insert(schema.sections)
      .values({
        id: params.id ?? crypto.randomUUID(),
        projectId: params.projectId,
        title: params.title,
        description: params.description ?? null,
        orderNum: params.orderNum ?? null,
      })
      .returning(),
  });
  return row;
}

export async function listSectionsForProject(db: Db, projectId: string) {
  return db
    .select()
    .from(schema.sections)
    .where(
      and(
        eq(schema.sections.projectId, projectId),
        isNull(schema.sections.archivedAt),
      ),
    )
    .orderBy(asc(schema.sections.orderNum), asc(schema.sections.createdAt));
}

// Returns active AND archived sections — local-first clients filter by archive
// state locally. Archived sections need to be on the client so
// the kanban can render them when the user toggles the Archived status
// filter (their archived tasks would otherwise be orphaned).
export async function listAllSectionsForUser(db: Db) {
  return db
    .select()
    .from(schema.sections)
    .orderBy(asc(schema.sections.orderNum), asc(schema.sections.createdAt));
}

export async function getSection(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.sections)
    .where(
      and(eq(schema.sections.id, id), isNull(schema.sections.archivedAt)),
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
  const [row] = await runEntityWrite(db, {
    entity: "sections",
    statement: db
      .update(schema.sections)
      .set(updates)
      .where(eq(schema.sections.id, id))
      .returning(),
  });
  return row ?? null;
}

// Archive a section and every task inside it. Tasks keep their
// sectionId so the relationship is preserved (an un-archive flow
// can restore them later); they just drop out of the active board
// via status="archived" + archivedAt. listSectionsForProject filters
// archived sections out; the full sectionsCollection on the client
// includes them so the kanban can render them when the user toggles
// the Archived status filter.
export async function archiveSection(
  db: Db,
  id: string,
  archivedAt = sqliteNow(),
) {
  const [, sectionRows] = await runEntitySyncTransaction(db, [
    {
      entity: "tasks",
      statement: db
        .update(schema.tasks)
        .set({ status: "archived", archivedAt, updatedAt: archivedAt })
        .where(eq(schema.tasks.sectionId, id))
        .returning({ id: schema.tasks.id }),
    },
    {
      entity: "sections",
      statement: db
        .update(schema.sections)
        .set({ archivedAt, updatedAt: archivedAt })
        .where(eq(schema.sections.id, id))
        .returning(),
    },
  ] as const);
  const [row] = sectionRows;
  return row ?? null;
}

// Un-archive a section. Tasks inside it stay archived — we can't
// reliably reconstruct their pre-archive status (the original status
// is overwritten on archive), and some may have been archived
// independently. The user un-archives individual tasks themselves
// from the archived task view.
export async function unarchiveSection(
  db: Db,
  id: string,
  updatedAt = sqliteNow(),
) {
  const [row] = await runEntityWrite(db, {
    entity: "sections",
    statement: db
      .update(schema.sections)
      .set({ archivedAt: null, updatedAt })
      .where(eq(schema.sections.id, id))
      .returning(),
  });
  return row ?? null;
}
