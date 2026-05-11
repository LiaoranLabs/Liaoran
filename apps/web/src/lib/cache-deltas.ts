import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * One snapshot captured before a delta mutates the cache. The factory
 * uses `restoreSnapshots` to roll back on mutation error.
 */
export type Snapshot = readonly [QueryKey, unknown];

interface InsertConfig<T> {
  /** Filter for which cached lists this entity belongs in. */
  predicate: (queryKey: QueryKey) => boolean;
  /** The new entity. Must carry a stable `id`. */
  entity: T;
  /** Position within the list. Defaults to "prepend". */
  position?: "prepend" | "append";
}

/**
 * Insert `entity` into every cached list whose query-key matches
 * `predicate`. Returns the snapshots the factory should restore on
 * rollback. Skipped (no snapshot recorded) when an entity with the
 * same id already exists in the target list — lets the optimistic
 * apply and the matching WS write-through race safely.
 */
export function insertEntityInto<T extends { id: string }>(
  qc: QueryClient,
  config: InsertConfig<T>,
): Snapshot[] {
  const { predicate, entity, position = "prepend" } = config;
  const snapshots: Snapshot[] = [];

  const cached = qc.getQueriesData<T[]>({
    predicate: (q) => predicate(q.queryKey),
  });

  for (const [key, list] of cached) {
    if (!Array.isArray(list)) continue;
    if (list.some((item) => item.id === entity.id)) continue;
    snapshots.push([key, list]);
    const next = position === "append" ? [...list, entity] : [entity, ...list];
    qc.setQueryData(key, next);
  }
  return snapshots;
}

/** Restore each captured snapshot. Wholesale rollback for mutation errors. */
export function restoreSnapshots(qc: QueryClient, snapshots: Snapshot[]): void {
  for (const [key, value] of snapshots) {
    qc.setQueryData(key, value);
  }
}

interface RemoveConfig {
  predicate: (queryKey: QueryKey) => boolean;
  id: string;
}

/**
 * Remove the entity with `id` from every cached list whose query-key
 * matches `predicate`. Skipped (no snapshot) for lists that didn't
 * contain the entity — keeps rollback minimal.
 */
export function removeEntityFrom<T extends { id: string }>(
  qc: QueryClient,
  config: RemoveConfig,
): Snapshot[] {
  const { predicate, id } = config;
  const snapshots: Snapshot[] = [];

  const cached = qc.getQueriesData<T[]>({
    predicate: (q) => predicate(q.queryKey),
  });

  for (const [key, list] of cached) {
    if (!Array.isArray(list)) continue;
    if (!list.some((item) => item.id === id)) continue;
    snapshots.push([key, list]);
    qc.setQueryData(
      key,
      list.filter((item) => item.id !== id),
    );
  }
  return snapshots;
}

interface PatchConfig<T> {
  /** Selects which cached *list* queries to patch. */
  listPredicate: (queryKey: QueryKey) => boolean;
  /**
   * Single detail query that holds this entity, e.g. `["tasks", id]`.
   * The cache value at this key must be a single entity `T` whose
   * `.id` equals `config.id`; passing a list key here will silently
   * corrupt it (the entity-shaped spread merge would overwrite the
   * array).
   */
  detailKey: QueryKey;
  id: string;
  patch: Partial<T> | ((current: T) => Partial<T>);
}

/**
 * Apply `patch` to the row identified by `id` in every cached list
 * matching `listPredicate`, and in the single detail query at
 * `detailKey`. Caches that don't contain the id are skipped (no
 * snapshot). The detail patch is captured separately so rollback
 * restores both shapes. An empty resolved patch (from a callback
 * returning `{}`) is treated as a no-op — no snapshot, no cache
 * write. Use this to model conditional skips like de-dup.
 */
export function patchEntityIn<T extends { id: string }>(
  qc: QueryClient,
  config: PatchConfig<T>,
): Snapshot[] {
  const { listPredicate, detailKey, id, patch } = config;
  const snapshots: Snapshot[] = [];

  const resolve = (current: T): Partial<T> =>
    typeof patch === "function" ? (patch as (c: T) => Partial<T>)(current) : patch;

  const cached = qc.getQueriesData<T[]>({
    predicate: (q) => listPredicate(q.queryKey),
  });
  for (const [key, list] of cached) {
    if (!Array.isArray(list)) continue;
    if (!list.some((item) => item.id === id)) continue;
    // Resolve patch per row so we can detect empty (skip) cases before snapshotting
    let touched = false;
    const next = list.map((item) => {
      if (item.id !== id) return item;
      const resolved = resolve(item);
      if (Object.keys(resolved).length === 0) return item;
      touched = true;
      return { ...item, ...resolved };
    });
    if (!touched) continue;
    snapshots.push([key, list]);
    qc.setQueryData(key, next);
  }

  const existing = qc.getQueryData<T>(detailKey);
  if (existing && existing.id === id) {
    const resolved = resolve(existing);
    if (Object.keys(resolved).length > 0) {
      snapshots.push([detailKey, existing]);
      qc.setQueryData(detailKey, { ...existing, ...resolved });
    }
  }

  return snapshots;
}

interface AddArrayFieldConfig<T, V> {
  listPredicate: (queryKey: QueryKey) => boolean;
  detailKey: QueryKey;
  id: string;
  field: keyof T;
  item: V;
  /** Used to de-dup if the array already contains `item`. */
  matchItem: (existing: V, incoming: V) => boolean;
}

/**
 * Append `item` to a list-typed field on the entity identified by
 * `id`, in every cached list whose key matches `listPredicate` plus
 * the detail query at `detailKey`. De-dups via `matchItem`.
 */
export function addToEntityArrayField<T extends { id: string }, V>(
  qc: QueryClient,
  config: AddArrayFieldConfig<T, V>,
): Snapshot[] {
  const { listPredicate, detailKey, id, field, item, matchItem } = config;
  return patchEntityIn<T>(qc, {
    listPredicate,
    detailKey,
    id,
    patch: (current: T) => {
      const arr = ((current[field] as unknown as V[]) ?? []).slice();
      if (arr.some((existing) => matchItem(existing, item))) {
        return {} as Partial<T>;
      }
      arr.push(item);
      return { [field]: arr } as unknown as Partial<T>;
    },
  });
}

interface RemoveArrayFieldConfig<T, V> {
  listPredicate: (queryKey: QueryKey) => boolean;
  detailKey: QueryKey;
  id: string;
  field: keyof T;
  matchItem: (existing: V) => boolean;
}

/**
 * Remove every element matching `matchItem` from a list-typed field
 * on the entity identified by `id`.
 */
export function removeFromEntityArrayField<T extends { id: string }, V>(
  qc: QueryClient,
  config: RemoveArrayFieldConfig<T, V>,
): Snapshot[] {
  const { listPredicate, detailKey, id, field, matchItem } = config;
  return patchEntityIn<T>(qc, {
    listPredicate,
    detailKey,
    id,
    patch: (current: T) => {
      const arr = ((current[field] as unknown as V[]) ?? []).filter(
        (v) => !matchItem(v),
      );
      return { [field]: arr } as unknown as Partial<T>;
    },
  });
}
