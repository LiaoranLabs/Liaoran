import * as React from "react";
import type { Collection } from "@tanstack/react-db";
import type {
  CommentWithAuthor,
  Label,
  Section,
  Task,
} from "../schemas/index";
import type { ProjectWithRole } from "../collections/projects";

/**
 * The set of TanStack DB collections that the shared read hooks
 * consume. Each app constructs these once at boot (with its own
 * QueryClient + api client) and passes them via CollectionProvider.
 *
 * Element types reflect what the queryFn actually puts in each
 * collection — not the raw schema. `projects` is joined with the
 * user's role; `comments` is always hydrated with author.
 *
 * Convention for read hooks built on top: pass the destructured
 * collection into the `useLiveQuery` deps array. The context value
 * is stable in production but tests / future multi-workspace flows
 * may swap it, and the cost of a stable-identity dep is zero.
 */
// Key type for every collection is `string` (matches the singletons'
// `getKey: (row) => row.id` / `row.name` shape). Pinning TKey here
// aligns with the singletons' tightened generics; the `Collection<T>`
// default of `string | number` is variance-incompatible at the
// `_lifecycle.setDeps` function position.
export interface Collections {
  tasks: Collection<Task, string>;
  projects: Collection<ProjectWithRole, string>;
  sections: Collection<Section, string>;
  labels: Collection<Label, string>;
  comments: Collection<CommentWithAuthor, string>;
  /**
   * Side-channel loaders for collections that start empty by design.
   * Each app's main.tsx / _layout.tsx wires the bound function from
   * its collection bundle (see apps/web/src/collections/comments.ts).
   * Required: pass `() => Promise.resolve()` if a platform genuinely
   * doesn't need lazy hydration.
   */
  loaders: {
    loadCommentsForTask: (taskId: string) => Promise<void>;
  };
}

const CollectionContext = React.createContext<Collections | null>(null);

// We deliberately keep this file .ts (not .tsx). The shared package is
// consumed source-first — Vite (web) / Metro (mobile) compile JSX, but
// `node --test --experimental-strip-types` only strips TS syntax and
// refuses to load .tsx. Using React.createElement keeps the test
// runner happy while staying readable for a one-line tree.
export function CollectionProvider({
  value,
  children,
}: {
  value: Collections;
  children: React.ReactNode;
}) {
  return React.createElement(
    CollectionContext.Provider,
    { value },
    children,
  );
}

export function useCollections(): Collections {
  const value = React.useContext(CollectionContext);
  if (!value) {
    throw new Error(
      "useCollections must be called inside a <CollectionProvider>. " +
        "Wrap the app root with <CollectionProvider value={...}> in main.tsx / _layout.tsx.",
    );
  }
  return value;
}
