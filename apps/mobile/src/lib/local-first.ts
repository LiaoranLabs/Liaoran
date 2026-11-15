import "./crypto-polyfill";

import { createLocalFirstClient, type LocalFirstClient } from "@liaoran/shared";
import { useMemo } from "react";
import { localDb, offlineRuntime } from "../offline/runtime";
import {
  canWriteSpace,
  getSpaceSnapshot,
  useSpaceSnapshot,
} from "../stores/space-store";

export const localFirstClient = createLocalFirstClient({
  db: localDb,
  sync: offlineRuntime,
});

export function getScopedLocalFirstClient(): LocalFirstClient {
  const scope = getSpaceSnapshot();
  function assertCurrent() {
    const current = getSpaceSnapshot();
    if (
      current.epoch !== scope.epoch ||
      current.userId !== scope.userId ||
      current.space?.id !== scope.space?.id
    )
      throw new Error("The selected account or team has changed");
  }
  function scopedProxy<T extends object>(target: T, writeMethod: keyof T): T {
    return new Proxy(target, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          assertCurrent();
          if (key === writeMethod && !canWriteSpace())
            return Promise.reject(new Error("This team is read-only"));
          return Reflect.apply(value, target, args);
        };
      },
    });
  }
  return createLocalFirstClient({
    db: scopedProxy(localDb, "enqueueLocalChanges"),
    sync: scopedProxy(offlineRuntime, "enqueueChanges"),
  });
}

export function useSpaceLocalFirstClient(): LocalFirstClient {
  const snapshot = useSpaceSnapshot();
  return useMemo(getScopedLocalFirstClient, [
    snapshot.epoch,
    snapshot.userId,
    snapshot.space?.id,
  ]);
}
