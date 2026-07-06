export async function touchUserUpdatedAt(
  controlDb: D1Database,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!userId) return false;

  const result = await controlDb
    .prepare('update "user" set "updated_at" = ? where "id" = ?')
    .bind(now.getTime(), userId)
    .run();
  return result.meta.changes > 0 || result.meta.rows_written > 0;
}
