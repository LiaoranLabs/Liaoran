/**
 * Delete every object under an R2 prefix. Used to clean up workspace
 * artifacts when a project / agent / agent_task is hard-deleted —
 * cascade FKs handle D1, but R2 has no such relation, so the caller
 * has to walk the bucket explicitly.
 *
 * Pages through `bucket.list({prefix, cursor})` with `truncated`
 * driving the loop, batches each page's keys into a single
 * `bucket.delete(keys[])` call (R2's batch delete handles up to 1000
 * keys per request, which matches the list page size).
 */
export async function purgeR2Prefix(
  bucket: R2Bucket,
  prefix: string,
): Promise<{ deleted: number }> {
  let cursor: string | undefined;
  let deleted = 0;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    const keys = page.objects.map((o) => o.key);
    if (keys.length > 0) {
      await bucket.delete(keys);
      deleted += keys.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { deleted };
}
