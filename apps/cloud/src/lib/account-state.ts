import { HTTPException } from "hono/http-exception";
import { PostgresStore, type PostgresBinding } from "../db/postgres";

export async function getAvailableAccount(
  postgres: PostgresBinding,
  userId: string,
): Promise<{ id: string; email: string; name: string } | null> {
  const [person] = await new PostgresStore(postgres).sql.exec<{ id: string; email: string; name: string }>(
    `SELECT id, email, name FROM "user" WHERE id = $1 AND kind = 'person'
     AND deletion_requested_at IS NULL AND deleted_at IS NULL`,
    userId,
  );
  return person ?? null;
}

export async function isAccountAvailable(
  postgres: PostgresBinding,
  userId: string,
): Promise<boolean> {
  return (await getAvailableAccount(postgres, userId)) !== null;
}

export async function assertAccountAvailable(
  postgres: PostgresBinding,
  userId: string,
): Promise<void> {
  if (!(await isAccountAvailable(postgres, userId)))
    throw new HTTPException(401, { message: "Account is unavailable" });
}

export async function isTenantAvailable(
  postgres: PostgresBinding,
  tenantId: string,
): Promise<boolean> {
  const rows = await new PostgresStore(postgres).sql.exec(
    `SELECT id FROM "user" WHERE id = $1 AND deletion_requested_at IS NULL AND deleted_at IS NULL`,
    tenantId,
  );
  return rows.length > 0;
}

export async function assertTenantAvailable(
  postgres: PostgresBinding,
  tenantId: string,
): Promise<void> {
  if (!(await isTenantAvailable(postgres, tenantId)))
    throw new HTTPException(401, { message: "Space is unavailable" });
}

export async function reactivateAccount(
  postgres: PostgresBinding,
  userId: string,
): Promise<boolean> {
  const rows = await new PostgresStore(postgres).sql.exec(
    `WITH cancelled AS (
       UPDATE "user" SET deletion_requested_at = NULL, deletion_purge_after = NULL, deletion_email = NULL, deletion_attempted_at = NULL
       WHERE id = $1 AND kind = 'person' AND deleted_at IS NULL AND deletion_processing_at IS NULL AND deletion_purge_after > now()
       RETURNING id
     )
     SELECT id FROM "user" WHERE id = $1 AND kind = 'person' AND deleted_at IS NULL
     AND (EXISTS (SELECT 1 FROM cancelled) OR deletion_requested_at IS NULL)`,
    userId,
  );
  return rows.length > 0;
}
