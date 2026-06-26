function readSessionToken(session: unknown): string | null {
  const value = session as { session?: { token?: unknown } } | null | undefined;
  const token = value?.session?.token;
  return typeof token === "string" && token ? token : null;
}

function readSessionId(session: unknown): string | null {
  const value = session as { session?: { id?: unknown } } | null | undefined;
  const id = value?.session?.id;
  return typeof id === "string" && id ? id : null;
}

export async function touchBetterAuthSessionUpdatedAt(
  controlDb: D1Database,
  session: unknown,
  now: Date = new Date(),
): Promise<boolean> {
  const token = readSessionToken(session);
  const id = token ? null : readSessionId(session);
  if (!token && !id) return false;

  await controlDb
    .prepare(
      token
        ? 'update "session" set "updated_at" = ? where "token" = ?'
        : 'update "session" set "updated_at" = ? where "id" = ?',
    )
    .bind(now.getTime(), token ?? id)
    .run();
  return true;
}
