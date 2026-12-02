import type { PostgresSql } from "../db/postgres";

export async function findProjectSection(
  sql: PostgresSql,
  projectId: string | null | undefined,
  sectionId: string,
) {
  if (!projectId) return null;
  const [section] = await sql.exec<{ id: string; archived: boolean }>(
    `SELECT id::text AS id, archived_at IS NOT NULL AS archived
     FROM sections
     WHERE project_id = $1 AND id::text = $2 AND purged_at IS NULL
     LIMIT 1`,
    projectId,
    sectionId.toLowerCase(),
  );
  return section ?? null;
}
