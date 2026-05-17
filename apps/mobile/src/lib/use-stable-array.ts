import { useRef } from "react";

/**
 * Returns the previously seen array reference whenever the new array
 * is content-equal to it (per-item identity by default).
 *
 * Wrap the `data` field returned by `useLiveQuery` in this hook — the
 * collection's emitter produces a fresh array reference on every WS
 * update or refetch, even when none of the rows changed. Downstream
 * `useMemo`/`useCallback`/`useEffect` hooks that have the array in
 * their deps would otherwise re-run on every network event, which is
 * how spurious imperative side effects (auto-paging, animation jitter,
 * `setPage`/`scrollTo` races) get triggered.
 *
 * TanStack DB collections reuse row references for rows that weren't
 * touched in the latest write, so `Object.is` per-item is enough to
 * detect "same content, new array". Long lists pay an O(N) compare
 * per render — still cheaper than the cascading re-renders this
 * prevents.
 */
export function useStableArray<T>(
  arr: T[] | undefined,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T[] | undefined {
  const ref = useRef<T[] | undefined>(arr);
  if (arr === ref.current) return arr;
  if (arr === undefined || ref.current === undefined) {
    ref.current = arr;
    return arr;
  }
  if (arr.length !== ref.current.length) {
    ref.current = arr;
    return arr;
  }
  for (let i = 0; i < arr.length; i++) {
    if (!isEqual(arr[i], ref.current[i])) {
      ref.current = arr;
      return arr;
    }
  }
  return ref.current;
}
