import type { Label } from "@liaoran/shared";
import { api } from "@/api/client";
import { labelsCollection } from "@/collections/labels";

/**
 * Idempotent server-side label create. Always POSTs — the local
 * labelsCollection cache survives a wrangler-dev D1 wipe, so a cached
 * row is no proof the server has the label. `createLabel` is
 * idempotent server-side: a duplicate POST reuses the existing row.
 *
 * Mirrors `apps/mobile/src/lib/task-labels.ts:ensureLabel` so the
 * quick-add flow on both clients converges on the same canonical row.
 */
export async function ensureLabel(
  name: string,
  kind: "label" | "context",
): Promise<Label> {
  const server = await api.post<Label>("/labels", {
    name,
    kind,
    projectId: null,
  });
  labelsCollection.utils.writeUpsert(server);
  return server;
}

export async function attachLabelToTask(
  taskId: string,
  labelName: string,
): Promise<void> {
  await api.post(
    `/labels/${encodeURIComponent(labelName)}/tasks/${taskId}`,
    {},
  );
}
