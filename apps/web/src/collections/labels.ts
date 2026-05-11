import type { Label } from "@liaoran/shared";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { queryClient as sharedQueryClient } from "@/query-client";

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
            normalizeForCreate(m.modified),
          );
          collection.utils.writeUpsert(serverRow);
        }
        queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/labels/${encodeURIComponent(m.original.name)}`);
        }
        // Deleting a label removes it from any tasks tagged with it.
        // Refresh tasks-collection so views update.
        queryClient.refetchQueries({ queryKey: ["tasks-collection"] });
        queryClient.invalidateQueries({ queryKey: ["labels-with-counts"] });
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
    }),
  );
  collection.startSyncImmediate();
  return collection;
}

// The optimistic Label we insert into the collection carries `null` for
// fields the user didn't fill in (matches the Label row shape the queryFn
// loads). The server's CreateLabelInput rejects null for `color` and
// `orderNum` (both `z.X().optional()` without `.nullable()`). Strip them
// before POSTing so Zod accepts the body. `projectId` is `.nullable()` —
// passes through unchanged.
const NULL_FIELDS_TO_STRIP = ["color", "orderNum"] as const;
function normalizeForCreate(label: Label): Label {
  const body = { ...label };
  for (const key of NULL_FIELDS_TO_STRIP) {
    if (body[key] === null) {
      delete (body as Record<string, unknown>)[key];
    }
  }
  return body;
}

export const labelsCollection = createLabelsCollection(sharedQueryClient);
