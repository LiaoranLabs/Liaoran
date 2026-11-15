import { useState } from "react";
import { toast } from "sonner";
import { assertSpaceWritable } from "./space-session";

interface MutationOptions<TResult> {
  onSuccess?: (result: TResult) => void;
  onError?: (err: unknown) => void;
}

export interface LocalMutation<TVars, TResult> {
  mutate: (vars: TVars, options?: MutationOptions<TResult>) => void;
  mutateAsync: (vars: TVars) => Promise<TResult>;
  isPending: boolean;
}

export function useLocalMutation<TVars, TResult = void>(config: {
  run: (vars: TVars) => Promise<TResult>;
  errorToast: string;
}): LocalMutation<TVars, TResult> {
  const [isPending, setIsPending] = useState(false);

  const exec = async (vars: TVars): Promise<TResult> => {
    assertSpaceWritable();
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
