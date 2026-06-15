import { createCommentsCollection as createShared } from "@liaoran/shared/collections/comments";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { offlineRuntime } from "@/offline/runtime";
import { queryClient as sharedQueryClient } from "@/query-client";

// Bridge the legacy single-arg signature to the new bundle-returning
// factory. The bundle exposes `collection` and the bound `loadCommentsForTask`
// loader; we destructure here so web's existing
// `import { commentsCollection, loadCommentsForTask } from "@/collections/comments"`
// pattern keeps working.
export function createCommentsCollection(queryClient: QueryClient) {
  return createShared({ api, queryClient }).collection;
}

const bundle = createShared({
  api,
  queryClient: sharedQueryClient,
  offline: offlineRuntime,
});
export const commentsCollection = bundle.collection;
export const loadCommentsForTask = bundle.loadCommentsForTask;
