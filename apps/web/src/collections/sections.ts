import { createSectionsCollection as createShared } from "@liaoran/shared/collections/sections";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { offlineRuntime } from "@/offline/runtime";
import { queryClient as sharedQueryClient } from "@/query-client";

export function createSectionsCollection(queryClient: QueryClient) {
  return createShared({ api, queryClient });
}

export const sectionsCollection = createShared({
  api,
  queryClient: sharedQueryClient,
  offline: offlineRuntime,
});
