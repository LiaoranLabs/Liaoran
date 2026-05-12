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

// Wire format renames the internal soft-delete column to its user-facing
// concept: archive. The DB still uses deleted_at; future migration can
// rename the column to align if we want.
type SectionRow = typeof schema.sections.$inferSelect;
const toWire = (row: SectionRow) => ({ ...row, archivedAt: row.deletedAt });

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
  return toWire(row);
}

export async function listSectionsForProject(db: Db, projectId: string) {
  const rows = await db
    .select()
    .from(schema.sections)
    .where(
      and(
        eq(schema.sections.projectId, projectId),
        isNull(schema.sections.deletedAt),
      ),
    )
    .orderBy(asc(schema.sections.orderNum), asc(schema.sections.createdAt));
  return rows.map(toWire);
}

// Returns active AND archived sections — the client filters by archive
// state in useLiveQuery. Archived sections need to be on the client so
// the kanban can render them when the user toggles the Archived status
// filter (their archived tasks would otherwise be orphaned).
export async function listAllSectionsForUser(db: Db) {
  const rows = await db
    .select()
    .from(schema.sections)
    .orderBy(asc(schema.sections.orderNum), asc(schema.sections.createdAt));
  return rows.map(toWire);
}

export async function getSection(db: Db, id: string) {
  const [row] = await db
    .select()
    .from(schema.sections)
    .where(
      and(eq(schema.sections.id, id), isNull(schema.sections.deletedAt)),
    )
    .limit(1);
  return row ? toWire(row) : null;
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
  return row ? toWire(row) : null;
}

// Archive a section and every task inside it. Tasks keep their
// sectionId so the relationship is preserved (an un-archive flow
// can restore them later); they just drop out of the active board
// via status="archived" + archivedAt. The section row stays in the
// DB with deletedAt set as the archive marker — listSectionsForProject
// filters those out.
export async function archiveSection(db: Db, id: string) {
  const now = sqliteNow();
  await db
    .update(schema.tasks)
    .set({ status: "archived", archivedAt: now, updatedAt: now })
    .where(eq(schema.tasks.sectionId, id));

  await db
    .update(schema.sections)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(schema.sections.id, id));
}

// Un-archive a section. Tasks inside it stay archived — we can't
// reliably reconstruct their pre-archive status (the original status
// is overwritten on archive), and some may have been archived
// independently. The user un-archives individual tasks themselves
// from the archived task view.
export async function unarchiveSection(db: Db, id: string) {
  const now = sqliteNow();
  const [row] = await db
    .update(schema.sections)
    .set({ deletedAt: null, updatedAt: now })
    .where(eq(schema.sections.id, id))
    .returning();
  return row ? toWire(row) : null;
}
