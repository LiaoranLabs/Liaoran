export function localSpaceDatabaseName(
  userId: string,
  spaceId: string | null,
  version = 1,
): string {
  if (spaceId)
    return `liaoran-space-db-${encodeURIComponent(JSON.stringify([userId, spaceId]))}-v${version}.sqlite3`;
  return `liaoran-local-db-${encodeURIComponent(userId)}-v${version}.sqlite3`;
}
