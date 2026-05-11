import { toast } from "sonner";

/**
 * Shared scaffolding for TanStack DB mutation hooks that wrap a single
 * `collection.X(...)` (or `createOptimisticAction(...)`) call. Hooks
 * collapse from ~22 lines to ~5 while preserving the React Query–style
 * `{ mutate, mutateAsync, isPending }` API caller components expect.
 *
 * Not used by hooks that need real `isPending` state (the bespoke
 * `useState`-backed createXxx hooks for entities where the server
 * allocates the id) or by hooks with custom post-persist logic
 * (e.g. useDeleteTask's archive/delete branching).
 */
interface Transaction {
  isPersisted: { promise: Promise<unknown> };
}

interface MutationOptions<TResult> {
  onSuccess?: (result: TResult) => void;
  onError?: (err: unknown) => void;
}

export interface CollectionMutation<TVars, TResult> {
  mutate: (vars: TVars, options?: MutationOptions<TResult>) => void;
  mutateAsync: (vars: TVars) => Promise<TResult>;
  isPending: false;
}

interface MakeCollectionMutationConfig<TVars, TResult> {
  /** Kick off the mutation. Returns the Transaction whose isPersisted.promise resolves on success. */
  run: (vars: TVars) => Transaction;
  /** Look up the canonical entity after the mutation settles. Omit for void mutations (deletes). */
  readBack?: (vars: TVars) => TResult | undefined;
  errorToast: string;
}

export function makeCollectionMutation<TVars, TResult = void>(
  config: MakeCollectionMutationConfig<TVars, TResult>,
): CollectionMutation<TVars, TResult> {
  return {
    mutate: (vars, options) => {
      const tx = config.run(vars);
      tx.isPersisted.promise
        .then(() => {
          const result = config.readBack?.(vars);
          options?.onSuccess?.(result as TResult);
        })
        .catch((err: unknown) => {
          toast.error(config.errorToast);
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars) => {
      const tx = config.run(vars);
      try {
        await tx.isPersisted.promise;
      } catch (err) {
        toast.error(config.errorToast);
        throw err;
      }
      return config.readBack?.(vars) as TResult;
    },
    isPending: false,
  };
}
