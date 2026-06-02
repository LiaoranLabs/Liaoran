import { commentsCollection } from "../collections/comments";
import { labelsCollection } from "../collections/labels";
import { projectsCollection } from "../collections/projects";
import { tasksCollection } from "../collections/tasks";
import { registerRemotePushToken } from "../lib/push-token-registration";
import { tokens } from "./tokens";

// Persist the bearer and wake every collection that already constructed
// (and emptily-fetched) during the pre-login window. queryCollection's
// utils.refetch() is what web uses to force a real network hit —
// queryClient.invalidateQueries doesn't make it through the collection
// wrapper reliably. Call after every successful sign-in / sign-up.
export async function applySession(token: string): Promise<void> {
  await tokens.setBearer(token);
  void registerRemotePushToken().catch(() => undefined);
  await Promise.all([
    tasksCollection.utils.refetch(),
    projectsCollection.utils.refetch(),
    labelsCollection.utils.refetch(),
    commentsCollection.utils.refetch(),
  ]);
}
