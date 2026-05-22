import type { Label } from "@liaoran/shared";
import {
  filterLabelsByKind,
  labelKindOf,
} from "@liaoran/shared/util/label-kind";
import { api } from "../api/client";
import { labelsCollection } from "../collections/labels";
import { tasksCollection } from "../collections/tasks";
import { normalizeTaskContexts } from "./normalize-task-contexts";

/**
 * Attach / detach labels and contexts on a task.
 *
 * Critical: `PATCH /tasks/:id` strips the `labels` body field and the
 * server response (without our labels) overwrites the optimistic state.
 * We use `tasksCollection.utils.writeUpsert` to bypass that PATCH, and
 * the dedicated `/labels/:name/tasks/:taskId` endpoints to persist.
 * For `kind="context"` the server re-derives `task.contexts` from the
 * join, so the same call covers both surfaces.
 */

export async function ensureLabel(
  name: string,
  kind: "label" | "context",
): Promise<Label> {
  // Always POST — the labelsCollection cache can outlive the server's
  // labels table (e.g. wrangler-dev D1 wipe) and tricking the attach
  // into a FOREIGN KEY error. createLabel is idempotent server-side.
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

export async function detachLabelFromTask(
  taskId: string,
  labelName: string,
): Promise<void> {
  await api.delete(
    `/labels/${encodeURIComponent(labelName)}/tasks/${taskId}`,
  );
}

/**
 * Diff the existing label/context set against `nextNames` and fire
 * attach / detach requests for the delta. Optimistic mirror via
 * writeUpsert, then refetch in the background so the canonical row
 * (with the joined labels) lands.
 */
export async function syncTaskLabels(
  taskId: string,
  nextNames: string[],
  kind: "label" | "context",
): Promise<void> {
  const task = tasksCollection.get(taskId);
  if (!task) return;
  const currentNames =
    kind === "context"
      ? normalizeTaskContexts(task.contexts)
      : filterLabelsByKind(task.labels, "label").map((l) => l.name);
  const toAdd = nextNames.filter((n) => !currentNames.includes(n));
  const toRemove = currentNames.filter((n) => !nextNames.includes(n));
  if (toAdd.length === 0 && toRemove.length === 0) return;

  const ensured = await Promise.all(
    toAdd.map((n) => ensureLabel(n, kind)),
  );
  const ensuredByName = new Map<string, Label>(
    ensured.map((l) => [l.name, l]),
  );

  tasksCollection.utils.writeUpsert(mergeLabelsIntoTask(task, nextNames, kind, ensuredByName));

  await Promise.all([
    ...toAdd.map((n) => attachLabelToTask(taskId, n)),
    ...toRemove.map((n) => detachLabelFromTask(taskId, n)),
  ]);

  // Background refetch — callers `void`-fire this function so awaiting
  // gains nothing for them, and the chips are already painted from the
  // writeUpsert above.
  void tasksCollection.utils.refetch();
}

interface MaybeTask {
  contexts?: string[] | null;
  labels?: Label[];
}

function mergeLabelsIntoTask<T extends MaybeTask>(
  task: T,
  nextNames: string[],
  kind: "label" | "context",
  ensuredByName: Map<string, Label>,
): T {
  if (kind === "context") {
    return {
      ...task,
      contexts: nextNames.length > 0 ? nextNames : null,
    };
  }
  const otherKinds = (task.labels ?? []).filter(
    (l) => labelKindOf(l) !== "label",
  );
  const sameKind = nextNames.flatMap((n) => {
    const row =
      ensuredByName.get(n) ??
      (task.labels ?? []).find(
        (l) => labelKindOf(l) === "label" && l.name === n,
      ) ??
      labelsCollection.get(n);
    return row ? [row] : [];
  });
  return { ...task, labels: [...otherKinds, ...sameKind] };
}
