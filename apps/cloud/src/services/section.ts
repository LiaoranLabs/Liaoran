import { SectionSchema } from "@liaoran/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../db/schema/tenant";

import {
  runEntitySyncTransaction,
  runEntityWrite,
  type EntityWriteDb,
  type TenantDb as Db,
} from "../db";

const isoNow = () => new Date().toISOString();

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

export function createSectionWrite(params: CreateSectionParams) {
  return {
    entity: "sections",
    statement: (tx: EntityWriteDb) =>
      tx
        .insert(schema.sections)
        .values({
          id: params.id ?? crypto.randomUUID(),
          projectId: params.projectId,
          title: params.title,
          description: params.description ?? null,
          orderNum: params.orderNum ?? null,
        })
        .returning(),
  } as const;
}

export async function createSection(db: Db, params: CreateSectionParams) {
  const [row] = await runEntityWrite(db, createSectionWrite(params));
  return row;
}

export function listProjectSections(db: Db, projectId: string) {
  return db
    .select({
      id: schema.sections.id,
      title: schema.sections.title,
      description: schema.sections.description,
    })
    .from(schema.sections)
    .where(
      and(
        eq(schema.sections.projectId, projectId),
        isNull(schema.sections.archivedAt),
        isNull(schema.sections.purgedAt),
      ),
    )
    .orderBy(
      sql`${schema.sections.orderNum} IS NULL`,
      asc(schema.sections.orderNum),
      asc(schema.sections.createdAt),
      asc(schema.sections.id),
    );
}

export async function updateSection(
  db: Db,
  id: string,
  patch: { title?: string; description?: string | null },
) {
  if (!z.guid().safeParse(id).success) return null;
  const [row] = await runEntityWrite(db, {
    entity: "sections",
    statement: (tx) =>
      tx
        .update(schema.sections)
        .set({ ...patch, updatedAt: isoNow() })
        .where(
          and(
            eq(schema.sections.id, id),
            isNull(schema.sections.purgedAt),
          ),
        )
        .returning(),
  });
  return row ?? null;
}

export const INVALID_SECTION_TITLE =
  "A section title must contain 1 to 255 characters.";

export function normalizeSectionTitle(title: string): string | null {
  const parsed = SectionSchema.shape.title.safeParse(title.trim());
  return parsed.success ? parsed.data : null;
}

export async function archiveSection(
  db: Db,
  id: string,
  archivedAt = isoNow(),
) {
  const [, sectionRows] = await runEntitySyncTransaction(db, [
    {
      entity: "tasks",
      statement: (tx) =>
        tx
          .update(schema.tasks)
          .set({ status: "archived", archivedAt, updatedAt: archivedAt })
          .where(eq(schema.tasks.sectionId, id))
          .returning({ id: schema.tasks.id }),
    },
    {
      entity: "sections",
      statement: (tx) =>
        tx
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
  updatedAt = isoNow(),
) {
  const [row] = await runEntityWrite(db, {
    entity: "sections",
    statement: (tx) =>
      tx
        .update(schema.sections)
        .set({ archivedAt: null, updatedAt })
        .where(eq(schema.sections.id, id))
        .returning(),
  });
  return row ?? null;
}
