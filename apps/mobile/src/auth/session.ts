import { labelsCollection } from "../collections/labels";
import { projectsCollection } from "../collections/projects";
import { sectionsCollection } from "../collections/sections";
import { tasksCollection } from "../collections/tasks";
import { registerRemotePushToken } from "../lib/push-token-registration";
import { queryClient } from "../query-client";
import { tokens } from "./tokens";

// Persist the bearer and wake every collection that already constructed
// (and emptily-fetched) during the pre-login window. queryCollection's
// utils.refetch() is what web uses to force a real network hit —
// queryClient.invalidateQueries doesn't make it through the collection
// wrapper reliably. Cancel first because an in-flight pre-login fetch
// with no data would otherwise be reused by refetch() and settle to [].
// Call after every successful sign-in / sign-up.
const EAGER_COLLECTIONS = [
  {
    queryKey: ["tasks-collection"],
    refetch: () => tasksCollection.utils.refetch(),
  },
  {
    queryKey: ["projects-collection"],
    refetch: () => projectsCollection.utils.refetch(),
  },
  {
    queryKey: ["labels-collection"],
    refetch: () => labelsCollection.utils.refetch(),
  },
  {
    queryKey: ["sections-collection"],
    refetch: () => sectionsCollection.utils.refetch(),
  },
] as const;

export async function applySession(token: string): Promise<void> {
  await tokens.setBearer(token);
  void registerRemotePushToken().catch(() => undefined);
  await Promise.all(
    EAGER_COLLECTIONS.map(({ queryKey }) =>
      queryClient.cancelQueries({ queryKey, exact: true }),
    ),
  );
  await Promise.all(EAGER_COLLECTIONS.map(({ refetch }) => refetch()));
}
