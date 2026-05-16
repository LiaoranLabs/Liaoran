import { createLabelsCollection as createShared } from "@liaoran/shared/collections/labels";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

export function createLabelsCollection(queryClient: QueryClient) {
  return createShared({ api, queryClient });
}

export const labelsCollection = createLabelsCollection(sharedQueryClient);
