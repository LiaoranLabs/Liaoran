import * as React from "react";
import type { LocalDb } from "../local-db/types.ts";
import type { LocalFirstSyncRuntime } from "../local-db/sync-runtime.ts";

export interface LocalFirstContextValue {
  db: LocalDb;
  sync: LocalFirstSyncRuntime;
}

const LocalFirstContext = React.createContext<LocalFirstContextValue | null>(
  null,
);

export function LocalFirstProvider({
  value,
  children,
}: {
  value: LocalFirstContextValue;
  children: React.ReactNode;
}) {
  return React.createElement(
    LocalFirstContext.Provider,
    { value },
    children,
  );
}

export function useLocalFirst(): LocalFirstContextValue {
  const value = React.useContext(LocalFirstContext);
  if (!value) {
    throw new Error(
      "useLocalFirst must be called inside a <LocalFirstProvider>.",
    );
  }
  return value;
}

export function useLocalDbSelector<T>(
  selector: (db: LocalDb) => T,
  deps: React.DependencyList = [],
): T {
  const { db } = useLocalFirst();
  const revision = React.useSyncExternalStore(
    React.useCallback((listener) => db.subscribe(listener), [db]),
    React.useCallback(() => db.getRevision(), [db]),
    React.useCallback(() => db.getRevision(), [db]),
  );
  // Selector identity is deliberately not a dependency: callers pass
  // inline closures, which would defeat the memo and re-run the selector
  // on every render — returning a fresh result identity each time and
  // cascading re-renders through everything memoized on it. Callers
  // list the values their selector closes over in `deps` instead; the
  // factory always holds the current render's selector, so when a dep
  // changes the matching closure runs.
  return React.useMemo(
    () => selector(db),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db, revision, ...deps],
  );
}
