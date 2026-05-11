import type { Label } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";
import { stripNullFields } from "@/lib/utils";

// CreateLabelInput rejects null for these (the DB-row shape allows null,
// the wire shape does not — both are `z.X().optional()` without `.nullable()`).
const LABEL_CREATE_NULL_FIELDS = [
  "color",
  "orderNum",
] as const satisfies readonly (keyof Label)[];

/**
 * Builds the labelsCollection bound to a QueryClient instance.
 *
 * The queryFn fires TWO parallel GET /labels requests — one per kind
 * (label + context). The server route filters by kind (defaults to
 * "label"), so a single request would only return half the data. We
 * accept the doubled round-trip at startup in exchange for keeping
 * both kinds in one collection for client-side live queries.
 *
 * getKey is `label.name` — the actual DB primary key (text column in
 * the labels table). Names are globally unique per user.
 */
export function createLabelsCollection(queryClient: QueryClient) {
  const collection = createCollection(
    queryCollectionOptions({
      queryClient,
      queryKey: ["labels-collection"],
      queryFn: async () => {
        const [labels, contexts] = await Promise.all([
          api.get<Label[]>("/labels?kind=label"),
          api.get<Label[]>("/labels?kind=context"),
        ]);
        return [...labels, ...contexts];
      },
      getKey: (label) => label.name,
      onInsert: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          const serverRow = await api.post<Label>(
            "/labels",
            stripNullFields(m.modified, LABEL_CREATE_NULL_FIELDS),
          );
          collection.utils.writeUpsert(serverRow);
        }
        queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/labels/${encodeURIComponent(m.original.name)}`);
          // Sync canonical so the optimistic delete sticks after handler resolves.
          try {
            collection.utils.writeDelete(m.original.name);
          } catch {
            /* already gone — fine */
          }
        }
        // Server cascades the label off affected tasks; their task.updated
        // WS events write through to tasksCollection.
        queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
    }),
  );
  // Eager sync (see tasks.ts for why — refetch() is a no-op on dormant collections).
  collection.startSyncImmediate();
  return collection;
}

export const labelsCollection = createLabelsCollection(sharedQueryClient);
