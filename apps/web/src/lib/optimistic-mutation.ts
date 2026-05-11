import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseMutationResult,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { restoreSnapshots, type Snapshot } from "./cache-deltas";

/**
 * Required shape of the delta context produced by `apply`. Carries
 * the snapshots the lifecycle restores on error; callers may extend
 * with additional fields (`optimistic` ids, etc.) used by `confirm`.
 */
export interface MutationDelta {
  snapshots: Snapshot[];
}

export interface OptimisticMutationConfig<TInput, TOutput, TDelta extends MutationDelta> {
  /** Network call. */
  mutationFn: (input: TInput) => Promise<TOutput>;

  /**
   * Apply the cache delta synchronously and return the delta context
   * (including snapshots for rollback). Runs before the network call
   * — the user sees the change in the same tick.
   */
  apply: (qc: QueryClient, input: TInput) => TDelta;

  /**
   * Optional swap-on-success step. Skip when client UUIDs make the
   * optimistic and real rows reference-equal; rely on the settle
   * invalidate to reconcile server-derived fields.
   */
  confirm?: (qc: QueryClient, output: TOutput, input: TInput, delta: TDelta) => void;

  /**
   * Keys to invalidate in onSettled as a safety net for shapes the
   * delta didn't reach (e.g., tasks-query facets).
   */
  invalidateOnSettle?: QueryKey[];

  /**
   * Toast message on error. A string is shown as-is; a function
   * receives the error and returns the message.
   */
  errorToast?: string | ((err: unknown) => string);
}

/**
 * Factory that returns a `useMutation`-shaped hook with the
 * snapshot → apply → on-error rollback+toast → on-success confirm
 * → on-settle invalidate lifecycle wired in.
 */
export function createOptimisticMutation<
  TInput,
  TOutput,
  TDelta extends MutationDelta,
>(
  config: OptimisticMutationConfig<TInput, TOutput, TDelta>,
): () => UseMutationResult<TOutput, Error, TInput, TDelta> {
  return function useOptimisticMutation() {
    const qc = useQueryClient();
    return useMutation<TOutput, Error, TInput, TDelta>({
      mutationFn: config.mutationFn,
      onMutate: (input) => config.apply(qc, input),
      onError: (err, _input, delta) => {
        if (delta) restoreSnapshots(qc, delta.snapshots);
        const message =
          typeof config.errorToast === "function"
            ? config.errorToast(err)
            : (config.errorToast ?? (err instanceof Error ? err.message : "Action failed."));
        toast.error(message);
      },
      onSuccess: (output, input, delta) => {
        if (config.confirm && delta) {
          config.confirm(qc, output, input, delta);
        }
      },
      onSettled: () => {
        if (!config.invalidateOnSettle) return;
        for (const key of config.invalidateOnSettle) {
          qc.invalidateQueries({ queryKey: key });
        }
      },
    });
  };
}
