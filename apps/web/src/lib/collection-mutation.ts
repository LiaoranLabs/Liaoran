import { useState } from "react";
import { toast } from "sonner";

/**
 * Shared scaffolding for TanStack DB mutation hooks. Two flavors:
 *
 * - `makeCollectionMutation` for hooks that wrap a single
 *   `collection.X(...)` (or `createOptimisticAction(...)`) call where
 *   the optimistic write happens immediately and the user doesn't
 *   need a pending indicator. Returns `isPending: false` (statically).
 *
 * - `useAsyncMutation` for hooks that do a real server round-trip
 *   without optimistic state (the server allocates an id, or parses
 *   the input). Returns a `useState`-backed `isPending` so submit
 *   buttons can gate against double-submit.
 *
 * Both preserve the React Query–style `{ mutate, mutateAsync, isPending }`
 * shape that caller components expect.
 */

interface Transaction {
  isPersisted: { promise: Promise<unknown> };
  mutations: ReadonlyArray<{ key: unknown }>;
}

interface MutationOptions<TResult> {
  onSuccess?: (result: TResult) => void;
  onError?: (err: unknown) => void;
}

export interface CollectionMutation<TVars, TResult> {
  mutate: (vars: TVars, options?: MutationOptions<TResult>) => void;
  mutateAsync: (vars: TVars) => Promise<TResult>;
  isPending: boolean;
}

interface MakeCollectionMutationConfig<TVars, TResult> {
  /** Kick off the mutation. Returns the Transaction whose isPersisted.promise resolves on success. */
  run: (vars: TVars) => Transaction;
  /**
   * Look up the canonical entity after the mutation settles. The
   * second arg gives access to the Transaction (e.g. for reading
   * `tx.mutations[0].key` when the id was generated inside `run`).
   * Omit for void mutations (deletes).
   */
  readBack?: (vars: TVars, tx: Transaction) => TResult | undefined;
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
          const result = config.readBack?.(vars, tx);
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
      return config.readBack?.(vars, tx) as TResult;
    },
    isPending: false,
  };
}

interface UseAsyncMutationConfig<TVars, TResult> {
  /** The actual work: hit the server, write the response into the collection, return it. */
  send: (vars: TVars) => Promise<TResult>;
  errorToast: string;
}

export function useAsyncMutation<TVars, TResult>(
  config: UseAsyncMutationConfig<TVars, TResult>,
): CollectionMutation<TVars, TResult> {
  const [isPending, setIsPending] = useState(false);

  const wrapped = async (vars: TVars): Promise<TResult> => {
    setIsPending(true);
    try {
      return await config.send(vars);
    } finally {
      setIsPending(false);
    }
  };

  return {
    mutate: (vars, options) => {
      wrapped(vars)
        .then((result) => options?.onSuccess?.(result))
        .catch((err: unknown) => {
          toast.error(config.errorToast);
          options?.onError?.(err);
        });
    },
    mutateAsync: async (vars) => {
      try {
        return await wrapped(vars);
      } catch (err) {
        toast.error(config.errorToast);
        throw err;
      }
    },
    isPending,
  };
}
