import {
  attachLocalLabelToTask,
  ensureLocalLabel,
  syncLocalTaskLabels,
  type Label,
} from "@liaoran/shared";
import { localFirstClient } from "@/lib/local-first";

/**
 * Thin web wrapper around the shared local-first label actions. Mirrors
 * apps/mobile/src/lib/task-labels.ts so quick-add flows converge.
 */
export async function ensureLabel(
  name: string,
  kind: "label" | "context",
): Promise<Label> {
  return ensureLocalLabel(localFirstClient, name, kind);
}

export async function attachLabelToTask(
  taskId: string,
  labelName: string,
): Promise<void> {
  await attachLocalLabelToTask(localFirstClient, taskId, labelName);
}

export async function syncTaskLabels(
  taskId: string,
  nextNames: string[],
  kind: "label" | "context",
): Promise<void> {
  await syncLocalTaskLabels(localFirstClient, taskId, nextNames, kind);
}
