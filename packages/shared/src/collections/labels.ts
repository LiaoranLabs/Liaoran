import type { Label } from "../schemas/index";
import type { HttpClient } from "../http/types";
import { createCollection } from "@tanstack/react-db";
import { queryCollectionOptions } from "@tanstack/query-db-collection";
import type { QueryClient } from "@tanstack/react-query";
import { stripNullFields } from "../util/strip-null-fields";
import type { OfflineRuntime } from "../offline/runtime";
import { offlineCollectionHandlers } from "./offline-handlers";

// CreateLabelInput rejects null for these (the DB-row shape allows null,
// the wire shape does not — both are `z.X().optional()` without `.nullable()`).
const LABEL_CREATE_NULL_FIELDS = [
  "color",
  "orderNum",
] as const satisfies readonly (keyof Label)[];

export interface CreateLabelsCollectionDeps {
  api: HttpClient;
  queryClient: QueryClient;
  /** Routes mutations through the offline outbox when provided. */
  offline?: OfflineRuntime;
}

/**
 * Builds the labelsCollection bound to a QueryClient + HttpClient.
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
export function createLabelsCollection({
  api,
  queryClient,
  offline,
}: CreateLabelsCollectionDeps) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cell: { current: any } = { current: null };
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
          await api.post<Label>(
            "/labels",
            stripNullFields(m.modified, LABEL_CREATE_NULL_FIELDS),
          );
        }
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      onDelete: async ({ transaction }) => {
        for (const m of transaction.mutations) {
          await api.delete(`/labels/${encodeURIComponent(m.original.name)}`);
        }
        // Server cascades the label off affected tasks; their task.updated
        // WS events write through to tasksCollection.
        queryClient.invalidateQueries({ queryKey: ["tasks-query"] });
      },
      ...(offline
        ? offlineCollectionHandlers<Label>({
            runtime: offline,
            entity: "label",
            cell,
            // Labels' primary key is the name (text column).
            getId: (label) => label.name,
          })
        : null),
    }),
  );
  cell.current = collection;
  offline?.registerCollection("label", collection);
  // Eager sync (see tasks.ts for why — refetch() is a no-op on dormant collections).
  collection.startSyncImmediate();
  return collection;
}
