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
