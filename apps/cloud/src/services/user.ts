import { UpdateUserProfileInputSchema } from "@liaoran/shared";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { createGlobalDb } from "../db";
import { DeletedAccountError, PostgresStore, type PostgresBinding } from "../db/postgres";
import * as globalSchema from "../db/schema/global";

export type GlobalDb = ReturnType<typeof createGlobalDb<typeof globalSchema>>;

const NULL_GTD_FIELDS = {
  avatarUrl: null,
  isAdmin: false,
  isBot: false,
} as const;

export async function getCurrentUser(db: GlobalDb, userId: string) {
  const [row] = await db
    .select({
      id: globalSchema.user.id,
      email: globalSchema.user.email,
      name: globalSchema.user.name,
      createdAt: globalSchema.user.createdAt,
    })
    .from(globalSchema.user)
    .where(eq(globalSchema.user.id, userId))
    .limit(1);
  if (!row) return null;
  return { ...row, email: row.email ?? "", ...NULL_GTD_FIELDS };
}

export async function updateCurrentUserProfile(
  postgres: PostgresBinding,
  userId: string,
  input: unknown,
) {
  const parsed = UpdateUserProfileInputSchema.safeParse(input);
  if (!parsed.success)
    throw new HTTPException(400, { message: "Invalid display name" });
  const store = new PostgresStore(postgres);
  const [person] = await store.sql.exec(
    `UPDATE "user" SET name = $2, updated_at = now()
     WHERE id = $1 AND kind = 'person' AND deletion_requested_at IS NULL AND deleted_at IS NULL
     RETURNING id`,
    userId, parsed.data.name,
  );
  if (!person) throw new HTTPException(401, { message: "Account is unavailable" });
  const organizations = await store.sql.exec<{ id: string }>(
    `SELECT o.id FROM organization_members m JOIN "user" o ON o.id = m.organization_id
     WHERE m.user_id = $1 AND o.kind = 'organization'
       AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL`,
    userId,
  );
  const updated = await Promise.all([userId, ...organizations.map(({ id }) => id)].map(async (tenantId) => {
    try {
      await new PostgresStore(postgres, tenantId).sql.exec(
        `INSERT INTO agents (id, name, avatar_url, bot_config, created_at, updated_at)
         SELECT u.id, u.name, NULL, NULL,
           to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         FROM "user" u WHERE u.id = $1 AND u.kind = 'person'
           AND u.deletion_requested_at IS NULL AND u.deleted_at IS NULL
           AND (u.id = $2 OR EXISTS (
             SELECT 1 FROM organization_members m JOIN "user" o ON o.id = m.organization_id
             WHERE m.user_id = u.id AND o.id = $2 AND o.kind = 'organization'
               AND o.deletion_requested_at IS NULL AND o.deleted_at IS NULL
           ))
         ON CONFLICT (tenant_key, id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
         WHERE agents.bot_config IS NULL`,
        userId, tenantId,
      );
      return tenantId;
    } catch (error) {
      if (!(error instanceof DeletedAccountError)) throw error;
      return null;
    }
  }));
  const tenantIds = updated.filter((id): id is string => id !== null);
  const user = await getCurrentUser(createGlobalDb(postgres, { schema: globalSchema }), userId);
  if (!user) throw new HTTPException(401, { message: "Account is unavailable" });
  return { user, tenantIds };
}
