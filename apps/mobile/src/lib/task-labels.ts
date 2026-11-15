import {
  attachLocalLabelToTask,
  detachLocalLabelFromTask,
  ensureLocalLabel,
  syncLocalTaskLabels,
  type Label,
} from "@liaoran/shared";
import { getScopedLocalFirstClient } from "./local-first";

export async function syncTaskLabels(
  taskId: string,
  nextNames: string[],
  kind: "label" | "context",
): Promise<void> {
  await syncLocalTaskLabels(
    getScopedLocalFirstClient(),
    taskId,
    nextNames,
    kind,
  );
}
