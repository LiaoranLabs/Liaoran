import type { Section } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

/**
 * Builds the sectionsCollection bound to a QueryClient instance.
 * Tests create isolated collections per test; production uses the
 * exported singleton.
 *
 * The queryFn fetches EVERY section the user can see — no projectId
 * filter — so live queries can client-side filter by projectId
 * without a round-trip when the user switches project context.
 * Sections are small (typically a handful per project), so the
 * full payload is cheap.
 */
export function createSectionsCollection(queryClient: QueryClient) {
  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["sections-collection"],
      queryFn: () => api.get<Section[]>("/sections"),
      getKey: (section) => section.id,
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const serverRow = await api.patch<Section>(
            `/sections/${m.original.id}`,
            m.changes,
          );
          collection.utils.writeUpsert(serverRow);
        }
      },
      onDelete: async ({ transaction }) => {
        // The collection-level "delete" is actually an archive on the
        // server: the section row is soft-deleted (deletedAt set) and
        // every task in it is marked status="archived". Tasks keep
        // their sectionId so the relationship survives. The route is
        // POST /sections/:id/archive — see apps/cloud/src/services/section.ts.
        for (const m of transaction.mutations) {
          await api.post(`/sections/${m.original.id}/archive`);
          try {
            collection.utils.writeDelete(m.original.id);
          } catch {
            /* already gone — fine */
          }
        }
        queryClient.refetchQueries({ queryKey: ["tasks-collection"] });
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
    }),
  );
  // Eager sync (see tasks.ts for why — refetch() is a no-op on dormant collections).
  collection.startSyncImmediate();
  return collection;
}

export const sectionsCollection = createSectionsCollection(sharedQueryClient);
