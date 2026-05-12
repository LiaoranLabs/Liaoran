import { useState } from "react";
import { toast } from "sonner";

/**
 * Shared scaffolding for TanStack DB mutation hooks.
 *
 * Wraps a Promise-returning `run` with:
 *  - `mutate` / `mutateAsync` in the React Query–style call shape callers expect
 *  - a `useState`-backed `isPending` for gating submit buttons
 *  - a unified error toast so call sites don't repeat the same one-liner
 *
 * For optimistic mutations that go through a TanStack DB collection
 * (collection.insert / .update / .delete or a `createOptimisticAction`),
 * have `run` await the returned `tx.isPersisted.promise` and then read
 * the canonical row out of the collection for the return value.
 */

interface MutationOptions<TResult> {
  onSuccess?: (result: TResult) => void;
  onError?: (err: unknown) => void;
}

export interface CollectionMutation<TVars, TResult> {
  mutate: (vars: TVars, options?: MutationOptions<TResult>) => void;
  mutateAsync: (vars: TVars) => Promise<TResult>;
  isPending: boolean;
}

export function useCollectionMutation<TVars, TResult = void>(config: {
  run: (vars: TVars) => Promise<TResult>;
  errorToast: string;
}): CollectionMutation<TVars, TResult> {
  const [isPending, setIsPending] = useState(false);

  const exec = async (vars: TVars): Promise<TResult> => {
    setIsPending(true);
    try {
      return await config.run(vars);
    } finally {
      setIsPending(false);
    }
  };

  return {
    mutate: (vars, options) => {
      exec(vars)
        .then((r) => options?.onSuccess?.(r))
        .catch((err: unknown) => {
          toast.error(config.errorToast);
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars) => {
      try {
        return await exec(vars);
      } catch (err) {
        toast.error(config.errorToast);
        throw err;
      }
    },
    isPending,
  };
}
