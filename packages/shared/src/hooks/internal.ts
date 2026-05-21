/**
 * Internal helpers for the read hooks in this directory. Not part of
 * the public API — apps consume the hook functions, not these.
 */

/**
 * Sentinel passed to `where(id == NONE_ID)` so the live query
 * deterministically matches no row when a caller hasn't yet supplied
 * a real id (e.g. `useTask(undefined)` before navigation lands).
 * Centralised so a single grep finds every use.
 */
export const NONE_ID = "__none__";

interface LiveLike<T> {
  data: T | undefined;
  status: string;
}

/**
 * Standard `{ data, isLoading, isError }` rollup that every read hook
 * returns. `gated` collapses to `data: undefined / isLoading: false`
 * when the hook was called with a missing id — the live query still
 * runs (matched against NONE_ID, returns nothing), but consumers see
 * the gated shape.
 */
export function toQueryState<T>(
  live: LiveLike<T>,
  gated: boolean = true,
): { data: T | undefined; isLoading: boolean; isError: boolean } {
  return {
    data: gated ? live.data : undefined,
    isLoading:
      gated && (live.status === "loading" || live.status === "idle"),
    isError: live.status === "error",
  };
}
