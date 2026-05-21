import * as React from "react";
import type { Collection } from "@tanstack/react-db";
import type {
  Comment,
  CommentWithAuthor,
  Label,
  Project,
  Section,
  Task,
} from "../schemas/index";

/**
 * The set of TanStack DB collections that the shared read hooks
 * consume. Each app constructs these once at boot (with its own
 * QueryClient + api client) and passes them via CollectionProvider.
 */
export interface Collections {
  tasks: Collection<Task>;
  projects: Collection<Project>;
  sections: Collection<Section>;
  labels: Collection<Label>;
  comments: Collection<Comment | CommentWithAuthor>;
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
