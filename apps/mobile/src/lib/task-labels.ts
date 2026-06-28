import {
  attachLocalLabelToTask,
  detachLocalLabelFromTask,
  ensureLocalLabel,
  syncLocalTaskLabels,
  type Label,
} from "@liaoran/shared";
import { localFirstClient } from "./local-first";

/**
 * Attach / detach labels and contexts on a task.
 *
 * Shared local-first actions keep `task_labels` and the task row's
 * `contexts` JSON in the same UserOpLog flow, so web and mobile pull
 * the same persisted state.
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

export async function detachLabelFromTask(
  taskId: string,
  labelName: string,
): Promise<void> {
  await detachLocalLabelFromTask(localFirstClient, taskId, labelName);
}

/**
 * Diff the existing label/context set against `nextNames`, enqueue the
 * SQL delta, and optimistically mirror the local task row.
 */
export async function syncTaskLabels(
  taskId: string,
  nextNames: string[],
  kind: "label" | "context",
): Promise<void> {
  await syncLocalTaskLabels(localFirstClient, taskId, nextNames, kind);
}
