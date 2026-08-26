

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
