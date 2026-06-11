import type { Section } from "../schemas/index";
import type { HttpClient } from "../http/types";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import type { OfflineRuntime } from "../offline/runtime";
import { offlineCollectionHandlers } from "./offline-handlers";

export interface CreateSectionsCollectionDeps {
  api: HttpClient;
  queryClient: QueryClient;
  /** Routes mutations through the offline outbox when provided. */
  offline?: OfflineRuntime;
}

/**
 * Builds the sectionsCollection bound to a QueryClient + HttpClient.
 *
 * The queryFn fetches EVERY section the user can see — no projectId
 * filter — so live queries can client-side filter by projectId
 * without a round-trip when the user switches project context.
 * Sections are small (typically a handful per project), so the
 * full payload is cheap.
 */
export function createSectionsCollection({
  api,
  queryClient,
  offline,
}: CreateSectionsCollectionDeps) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cell: { current: any } = { current: null };
  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["sections-collection"],
      queryFn: () => api.get<Section[]>("/sections"),
      getKey: (section) => section.id,
      onUpdate: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.patch<Section>(`/sections/${m.original.id}`, m.changes);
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
        }
        // Archive cascades to tasks — refresh that collection too.
        queryClient.refetchQueries({ queryKey: ["tasks-collection"] });
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      // Offline mode queues the archive; the post-drain reconcile
      // refetches every collection, which covers the task cascade.
      ...(offline
        ? offlineCollectionHandlers<Section>({
            runtime: offline,
            entity: "section",
            cell,
            getId: (section) => section.id,
          })
        : null),
    }),
  );
  cell.current = collection;
  offline?.registerCollection("section", collection);
  // Eager sync (see tasks.ts for why — refetch() is a no-op on dormant collections).
  collection.startSyncImmediate();
  return collection;
}
