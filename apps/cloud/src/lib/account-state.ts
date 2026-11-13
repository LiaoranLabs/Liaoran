import { HTTPException } from "hono/http-exception";
import { PostgresStore, type PostgresBinding } from "../db/postgres";

export async function isAccountAvailable(
  postgres: PostgresBinding,
  userId: string,
): Promise<boolean> {
  const rows = await new PostgresStore(postgres).sql.exec(
    `SELECT id FROM "user" WHERE id = $1 AND deletion_requested_at IS NULL`,
    userId,
  );
  return rows.length > 0;
}

export async function assertAccountAvailable(
  postgres: PostgresBinding,
  userId: string,
): Promise<void> {
  if (!(await isAccountAvailable(postgres, userId)))
    throw new HTTPException(401, { message: "Account is unavailable" });
}

export async function reactivateAccount(
  postgres: PostgresBinding,
  userId: string,
): Promise<boolean> {
  const rows = await new PostgresStore(postgres).sql.exec(
    `WITH cancelled AS (
       UPDATE "user" SET deletion_requested_at = NULL, deletion_purge_after = NULL, deletion_email = NULL, deletion_attempted_at = NULL
       WHERE id = $1 AND deleted_at IS NULL AND deletion_processing_at IS NULL AND deletion_purge_after > now()
       RETURNING id
     )
     SELECT id FROM "user" WHERE id = $1
     AND (EXISTS (SELECT 1 FROM cancelled) OR deletion_requested_at IS NULL)`,
    userId,
  );
  return rows.length > 0;
}
