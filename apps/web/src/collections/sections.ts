import { createSectionsCollection as createShared } from "@liaoran/shared/collections/sections";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

export function createSectionsCollection(queryClient: QueryClient) {
  return createShared({ api, queryClient });
}

export const sectionsCollection = createSectionsCollection(sharedQueryClient);
